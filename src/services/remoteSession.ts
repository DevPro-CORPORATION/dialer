/**
 * Consent-based remote screen sharing, presence, timed consent memory, and
 * real-time relay messaging for DevPro Dialer.
 *
 * Security invariants:
 * - Zero secrets, private keys, or admin elevation logic exist in this public module.
 * - Remote screen capture ALWAYS requires explicit user confirmation first.
 * - Re-granting consent transitions cleanly from IDLE / STOPPED / REVOKED / DENIED
 *   back to ACTIVE (never sticks on REVOKED).
 * - Handles SCREEN_START, SCREEN_STOP, TOUCH_INPUT, NAV_ACTION, TEXT_INPUT, and
 *   CLIPBOARD_SYNC visibly (no silently swallowed commands).
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import { nativeAgent } from "./nativeAgent";
import { getActiveServerBaseUrl, getActiveServerWsUrl } from "./serverConfig";
import { APP_BUILD, APP_RELEASE_TAG } from "../theme";
import type { DualEnvelopeMessage } from "./envelopeCrypto";
import {
  decryptAndStoreIncomingEnvelope,
  type LocalMessageRecord,
  type RelayMessage,
} from "./messages";

export type RemoteSessionState = "IDLE" | "ACTIVE" | "STOPPED" | "REVOKED" | "DENIED" | "ERROR";
export type ConsentDuration = "5m" | "60m" | "until_changed" | "deny";

export interface SavedConsent {
  state: "ACTIVE" | "DENIED" | "REVOKED" | "STOPPED";
  duration: ConsentDuration;
  expiresAt: number | null;
  updatedAt: number;
}

export interface IncomingCallInfo {
  callId: string;
  fromId: string;
  livekitRoom: string;
  ts: number;
}

export interface BroadcastAlert {
  broadcastId: string;
  title: string;
  message: string;
  priority: "high" | "emergency";
  sentBy: string;
  sentAt: number;
}

export interface RemoteSessionSnapshot {
  state: RemoteSessionState;
  wsConnected: boolean;
  deviceId: string | null;
  roomName: string | null;
  pendingScreenRoom: string | null;
  tokenReady: boolean;
  incomingCall: IncomingCallInfo | null;
  adminTerminatedCall: { callId: string; reason: string; ts: number } | null;
  broadcast: BroadcastAlert | null;
  consentDuration: ConsentDuration | null;
  consentExpiresAt: number | null;
  lastError: string | null;
  lastCommand: string | null;
}

const CONSENT_KEY = "dialer:consent:v2";
const DEVICE_ID_KEY = "dialer:deviceId";

export async function getOrCreateDeviceId(preferredIdentity?: string | null): Promise<string> {
  if (preferredIdentity && preferredIdentity.trim()) {
    return preferredIdentity.trim();
  }
  const existing = await AsyncStorage.getItem(DEVICE_ID_KEY);
  if (existing && existing.trim()) return existing.trim();
  const suffix = Math.random().toString(36).slice(2, 8);
  const generated = `dialer-${Platform.OS}-${suffix}`;
  await AsyncStorage.setItem(DEVICE_ID_KEY, generated);
  return generated;
}

export function formatRemainingConsent(expiresAt: number | null, nowMs = Date.now()): string {
  if (expiresAt === null) return "Until I change it";
  const remainingSec = Math.max(0, Math.floor((expiresAt - nowMs) / 1000));
  if (remainingSec === 0) return "Expired";
  const m = Math.floor(remainingSec / 60);
  const s = remainingSec % 60;
  return `${m}m ${String(s).padStart(2, "0")}s remaining`;
}

export class ConsentRemoteSession {
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private intentionalClose = false;
  private deviceId: string | null = null;
  private label: string = `DevPro Dialer (${Platform.OS})`;
  private snapshot: RemoteSessionSnapshot = {
    state: "IDLE",
    wsConnected: false,
    deviceId: null,
    roomName: null,
    pendingScreenRoom: null,
    tokenReady: false,
    incomingCall: null,
    adminTerminatedCall: null,
    broadcast: null,
    consentDuration: null,
    consentExpiresAt: null,
    lastError: null,
    lastCommand: null,
  };
  private listeners = new Set<(s: RemoteSessionSnapshot) => void>();
  private messageListeners = new Set<(msg: RelayMessage) => void>();
  private dualListeners = new Set<(msg: LocalMessageRecord) => void>();

  onDualEnvelope(fn: (msg: LocalMessageRecord) => void): () => void {
    this.dualListeners.add(fn);
    return () => {
      this.dualListeners.delete(fn);
    };
  }

  sendDualEnvelope(envelope: DualEnvelopeMessage): void {
    this.sendJson("DUAL_ENVELOPE_MSG", envelope as unknown as Record<string, unknown>);
    this.emit({ lastCommand: `DUAL_ENVELOPE_MSG sent (${envelope.type}, ${envelope.msgId.slice(0, 8)})` });
  }

  sendMsgAck(msgId: string): void {
    this.sendJson("MSG_ACK", { msgId });
  }

  subscribe(fn: (s: RemoteSessionSnapshot) => void): () => void {
    this.listeners.add(fn);
    fn({ ...this.snapshot });
    return () => {
      this.listeners.delete(fn);
    };
  }

  onRelayMessage(fn: (msg: RelayMessage) => void): () => void {
    this.messageListeners.add(fn);
    return () => {
      this.messageListeners.delete(fn);
    };
  }

  private emit(patch: Partial<RemoteSessionSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    const snap = { ...this.snapshot };
    for (const fn of this.listeners) fn(snap);
  }

  private scheduleExpiry(expiresAt: number | null) {
    if (this.expiryTimer) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
    if (!expiresAt) return;
    const delay = expiresAt - Date.now();
    if (delay <= 0) {
      this.expireConsent();
      return;
    }
    this.expiryTimer = setTimeout(() => this.expireConsent(), delay);
  }

  private async expireConsent() {
    await AsyncStorage.removeItem(CONSENT_KEY);
    this.emit({
      state: "IDLE",
      roomName: null,
      pendingScreenRoom: null,
      tokenReady: false,
      consentDuration: null,
      consentExpiresAt: null,
      lastCommand: "Timed consent expired.",
    });
    this.sendJson("CONSENT_UPDATE", {
      consentState: "IDLE",
      consentExpiresAt: null,
      platform: Platform.OS,
    });
  }

  private sendJson(type: string, payload: Record<string, unknown>) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type, payload }));
      } catch {
        // Reconnect handles transient errors.
      }
    }
  }

  /**
   * Requests a scoped room-locked LiveKit screen-share token from the Worker
   * for `scr-<deviceId>`. Surfaces errors visibly in the Remote Session card.
   */
  async prepareScreenShareToken(roomName: string) {
    const devId = this.deviceId;
    if (!devId) {
      this.emit({ lastError: "Device ID not initialized yet.", tokenReady: false });
      return;
    }
    try {
      const resp = await fetch(`${getActiveServerBaseUrl()}/api/dialer/livekit-token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId: devId, roomName }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        url?: string;
        token?: string;
        roomName?: string;
        error?: string;
      };
      if (!resp.ok || !data.token) {
        this.emit({
          tokenReady: false,
          lastError: data.error || `LiveKit token request failed (HTTP ${resp.status}).`,
        });
        return;
      }
      if (nativeAgent.available && Platform.OS === "android") {
        const targetRoom = data.roomName ?? roomName;
        await nativeAgent.requestMediaProjection(targetRoom, data.url, data.token);
        this.emit({
          roomName: targetRoom,
          tokenReady: true,
          pendingScreenRoom: null,
          lastError: null,
          lastCommand: `${targetRoom}: Launched Android MediaProjection consent prompt.`,
        });
        return;
      }
      const platformNote =
        Platform.OS === "ios"
          ? "iOS sandbox blocks background screen capture. Use ReplayKit Broadcast."
          : "LiveKit token ready — rebuild with native plugin to launch MediaProjection.";
      this.emit({
        roomName: data.roomName ?? roomName,
        tokenReady: true,
        pendingScreenRoom: null,
        lastError: null,
        lastCommand: `${roomName}: ${platformNote}`,
      });
    } catch (err) {
      this.emit({
        tokenReady: false,
        lastError: err instanceof Error ? err.message : "Failed to prepare LiveKit screen-share token.",
      });
    }
  }

  dismissScreenPrompt() {
    this.emit({ pendingScreenRoom: null, lastCommand: "Screen share request dismissed." });
  }

  respondToCall(call: IncomingCallInfo, accept: boolean) {
    this.sendJson(accept ? "CALL_ACCEPT" : "CALL_HANGUP", {
      callId: call.callId,
      targetDeviceId: call.fromId,
      livekitRoom: call.livekitRoom,
      reason: accept ? "accepted" : "declined",
    });
    if (accept) {
      if (nativeAgent.available && Platform.OS === "android") {
        nativeAgent.updateVoipCallState("ACTIVE").catch(() => {});
      }
      this.prepareCallAudioToken(call.livekitRoom);
    } else if (nativeAgent.available && Platform.OS === "android") {
      nativeAgent.updateVoipCallState("REJECTED").catch(() => {});
    }
    this.emit({
      incomingCall: null,
      lastCommand: accept
        ? `Accepted call from ${call.fromId} (${call.livekitRoom})`
        : `Declined call from ${call.fromId}`,
    });
  }

  sendCallRing(targetDeviceId: string, callId: string, livekitRoom: string) {
    this.sendJson("CALL_RING", {
      callId,
      targetDeviceId,
      livekitRoom,
      codec: "opus",
    });
    this.prepareCallAudioToken(livekitRoom);
    this.emit({ lastCommand: `CALL_RING sent to ${targetDeviceId} (${livekitRoom})` });
  }

  sendCallHangup(targetDeviceId: string, callId: string, reason = "hangup") {
    this.sendJson("CALL_HANGUP", {
      callId,
      targetDeviceId,
      reason,
    });
    if (nativeAgent.available && Platform.OS === "android") {
      nativeAgent.updateVoipCallState("ENDED").catch(() => {});
    }
    this.emit({ incomingCall: null, lastCommand: `CALL_HANGUP (${reason})` });
  }

  async prepareCallAudioToken(roomName: string): Promise<boolean> {
    const devId = this.deviceId;
    if (!devId) return false;
    try {
      const resp = await fetch(`${getActiveServerBaseUrl()}/api/dialer/livekit-token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId: devId, roomName }),
      });
      const data = (await resp.json().catch(() => ({}))) as { token?: string; error?: string };
      if (!resp.ok || !data.token) {
        this.emit({ lastError: data.error || `Call audio token failed (HTTP ${resp.status})` });
        return false;
      }
      this.emit({
        roomName,
        tokenReady: true,
        lastError: null,
        lastCommand: `Opus audio room ready (${roomName})`,
      });
      return true;
    } catch (err) {
      this.emit({
        lastError: err instanceof Error ? err.message : "Failed to fetch LiveKit audio token.",
      });
      return false;
    }
  }

  async claimPairingCode(code: string, label?: string): Promise<string> {
    const resp = await fetch(`${getActiveServerBaseUrl()}/api/pair/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: code.trim().toUpperCase(), platform: Platform.OS, label }),
    });
    const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; deviceId?: string; error?: string };
    if (!resp.ok || !data.deviceId) {
      throw new Error(data.error || `Pairing failed (HTTP ${resp.status})`);
    }
    await AsyncStorage.setItem(DEVICE_ID_KEY, data.deviceId);
    this.deviceId = data.deviceId;
    this.disconnect();
    await this.connect(data.deviceId);
    return data.deviceId;
  }

  async connect(preferredIdentity?: string | null) {
    const devId = await getOrCreateDeviceId(preferredIdentity);
    this.deviceId = devId;
    this.label = preferredIdentity ? `${preferredIdentity} (${Platform.OS})` : `DevPro Dialer (${Platform.OS})`;
    this.intentionalClose = false;

    try {
      const raw = await AsyncStorage.getItem(CONSENT_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as SavedConsent;
        const stillValid =
          saved.state === "ACTIVE" &&
          (saved.expiresAt === null || saved.expiresAt > Date.now());
        if (stillValid) {
          this.emit({
            deviceId: devId,
            state: "ACTIVE",
            roomName: `scr-${devId}`,
            consentDuration: saved.duration,
            consentExpiresAt: saved.expiresAt,
            lastError: null,
          });
          this.scheduleExpiry(saved.expiresAt);
        } else {
          await AsyncStorage.removeItem(CONSENT_KEY);
          this.emit({
            deviceId: devId,
            state: "IDLE",
            roomName: null,
            consentDuration: null,
            consentExpiresAt: null,
          });
        }
      } else {
        this.emit({ deviceId: devId });
      }
    } catch {
      this.emit({ deviceId: devId });
    }

    this.openSocket();
  }

  private openSocket() {
    if (!this.deviceId) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const qs = new URLSearchParams({
      deviceId: this.deviceId,
      platform: Platform.OS,
      label: this.label,
    });
    const socket = new WebSocket(`${getActiveServerWsUrl()}?${qs.toString()}`);
    this.ws = socket;

    socket.onopen = () => {
      this.emit({ wsConnected: true, lastError: null });
      const isConsentValid =
        this.snapshot.state === "ACTIVE" &&
        (this.snapshot.consentExpiresAt === null ||
          this.snapshot.consentExpiresAt > Date.now());
      this.sendJson("DIALER_HELLO", {
        platform: Platform.OS,
        label: this.label,
        appVersion: APP_RELEASE_TAG,
        buildNumber: APP_BUILD,
        consentState: isConsentValid ? "ACTIVE" : "IDLE",
        consentExpiresAt: isConsentValid ? this.snapshot.consentExpiresAt : null,
      });
    };

    socket.onmessage = (evt) => {
      try {
        const msg = JSON.parse(String(evt.data)) as {
          type?: string;
          payload?: Record<string, unknown>;
        };
        if (msg.type === "DUAL_ENVELOPE_MSG" && msg.payload?.msgId) {
          const env = msg.payload as unknown as DualEnvelopeMessage;
          decryptAndStoreIncomingEnvelope(env).then((rec) => {
            if (!rec.decryptError) {
              this.sendMsgAck(env.msgId);
            }
            for (const fn of this.dualListeners) fn(rec);
          });
          return;
        }
        if (msg.type === "RELAY_MESSAGE" && msg.payload) {
          const relay: RelayMessage = {
            id: String(msg.payload.id ?? ""),
            fromId: String(msg.payload.fromId ?? "admin"),
            toId: String(msg.payload.toId ?? this.deviceId ?? ""),
            body: String(msg.payload.body ?? ""),
            status: String(msg.payload.status ?? "delivered"),
            createdAt: Number(msg.payload.createdAt ?? Date.now()),
          };
          if (relay.id) {
            for (const fn of this.messageListeners) fn(relay);
          }
          return;
        }
        if (msg.type === "CONSENT_ACK" && msg.payload) {
          const serverState = String(msg.payload.consentState ?? "IDLE").toUpperCase();
          if (
            serverState === "ACTIVE" ||
            serverState === "IDLE" ||
            serverState === "STOPPED" ||
            serverState === "REVOKED" ||
            serverState === "DENIED"
          ) {
            this.emit({ state: serverState as RemoteSessionState });
          }
          return;
        }
        if (msg.type === "CALL_RING" && msg.payload) {
          const callId = String(msg.payload.callId ?? `call-${Date.now()}`);
          const fromId = String((msg as { deviceId?: string }).deviceId ?? msg.payload.fromId ?? "caller");
          const livekitRoom = String(msg.payload.livekitRoom ?? `call-${this.deviceId ?? "device"}`);
          if (nativeAgent.available && Platform.OS === "android") {
            nativeAgent.triggerIncomingVoipRing(callId, fromId, livekitRoom).catch(() => {});
          }
          this.emit({
            incomingCall: { callId, fromId, livekitRoom, ts: Date.now() },
          });
          return;
        }
        if (msg.type === "CALL_ACCEPT") {
          if (nativeAgent.available && Platform.OS === "android") {
            nativeAgent.updateVoipCallState("CONNECTED").catch(() => {});
          }
          this.emit({ lastCommand: "Call connected." });
          return;
        }
        if (msg.type === "CALL_STATE" && msg.payload) {
          const st = String(msg.payload.state ?? msg.payload.callState ?? "").toUpperCase();
          if (st && nativeAgent.available && Platform.OS === "android") {
            nativeAgent.updateVoipCallState(st).catch(() => {});
          }
          this.emit({ lastCommand: `Call state: ${st || "updated"}` });
          return;
        }
        if (msg.type === "CALL_HANGUP") {
          const reason = String(msg.payload?.reason ?? "ended").toUpperCase();
          if (nativeAgent.available && Platform.OS === "android") {
            const term = reason.includes("BUSY") ? "BUSY" : reason.includes("REJECT") || reason.includes("DECLINE") ? "REJECTED" : "ENDED";
            nativeAgent.updateVoipCallState(term).catch(() => {});
          }
          this.emit({ incomingCall: null, lastCommand: "Call ended." });
          return;
        }
        if (msg.type === "CALL_TERMINATE") {
          const callId = String(msg.payload?.callId ?? "active");
          const reason = String(msg.payload?.reason ?? "terminated_by_admin");
          if (nativeAgent.available && Platform.OS === "android") {
            nativeAgent.hangupCall().catch(() => {});
            nativeAgent.stopRingAudio().catch(() => {});
          }
          this.emit({
            incomingCall: null,
            adminTerminatedCall: { callId, reason, ts: Date.now() },
            lastCommand: "Call ended by administrator",
          });
          return;
        }
        if (msg.type === "ORG_BROADCAST" && msg.payload) {
          if (nativeAgent.available && Platform.OS === "android") {
            nativeAgent.playAlertChime().catch(() => {});
          }
          this.emit({
            broadcast: {
              broadcastId: String(msg.payload.broadcastId ?? `bc-${Date.now()}`),
              title: String(msg.payload.title ?? "Broadcast Alert"),
              message: String(msg.payload.message ?? ""),
              priority: msg.payload.priority === "emergency" ? "emergency" : "high",
              sentBy: String(msg.payload.sentBy ?? "admin"),
              sentAt: Number(msg.payload.sentAt ?? Date.now()),
            },
            lastCommand: `Broadcast: ${String(msg.payload.title ?? "Alert")}`,
          });
          return;
        }
        if (msg.type === "SCREEN_START") {
          const requestedRoom =
            typeof msg.payload?.livekitRoom === "string" && msg.payload.livekitRoom.trim()
              ? msg.payload.livekitRoom.trim()
              : `scr-${this.deviceId ?? "device"}`;
          if (this.snapshot.state === "ACTIVE") {
            this.emit({
              roomName: requestedRoom,
              pendingScreenRoom: requestedRoom,
              lastCommand: `SCREEN_START received (${requestedRoom}) — preparing token...`,
              lastError: null,
            });
            this.prepareScreenShareToken(requestedRoom);
          } else {
            this.emit({
              pendingScreenRoom: requestedRoom,
              lastCommand: `Admin requested screen share (${requestedRoom}) — tap Allow to start.`,
            });
          }
          return;
        }
        if (msg.type === "SCREEN_STOP") {
          this.stop("Stopped by remote admin");
          return;
        }
        if (this.snapshot.state !== "ACTIVE") {
          if (msg.type === "TOUCH_INPUT" || msg.type === "NAV_ACTION" || msg.type === "TEXT_INPUT" || msg.type === "CLIPBOARD_SYNC") {
            this.emit({ lastCommand: `Blocked ${msg.type} (consent is ${this.snapshot.state}).` });
          }
          return;
        }
        switch (msg.type) {
          case "TOUCH_INPUT":
            this.emit({
              lastCommand: `TOUCH_INPUT ${String(msg.payload?.action ?? "tap")} (${String(msg.payload?.xNorm ?? 0)}, ${String(msg.payload?.yNorm ?? 0)})`,
            });
            break;
          case "NAV_ACTION":
            this.emit({
              lastCommand: `NAV_ACTION ${String(msg.payload?.action ?? "unknown")}`,
            });
            break;
          case "TEXT_INPUT":
            this.emit({
              lastCommand: `TEXT_INPUT (${String(msg.payload?.text ?? "").length} chars)`,
            });
            break;
          case "CLIPBOARD_SYNC":
            this.emit({
              lastCommand: `CLIPBOARD_SYNC (${String(msg.payload?.direction ?? "push")})`,
            });
            break;
          default:
            break;
        }
      } catch (err) {
        this.emit({
          lastError: err instanceof Error ? `Frame error: ${err.message}` : "Malformed signaling frame.",
        });
      }
    };

    socket.onerror = () => {
      this.emit({ wsConnected: false, lastError: "Signaling connection interrupted — retrying." });
    };

    socket.onclose = () => {
      this.ws = null;
      this.emit({ wsConnected: false });
      if (!this.intentionalClose) {
        this.reconnectTimer = setTimeout(() => this.openSocket(), 4000);
      }
    };
  }

  async setConsent(duration: ConsentDuration, preferredIdentity?: string | null) {
    if (!this.deviceId) {
      await this.connect(preferredIdentity);
    }
    const devId = this.deviceId!;

    if (duration === "deny") {
      if (this.expiryTimer) {
        clearTimeout(this.expiryTimer);
        this.expiryTimer = null;
      }
      await AsyncStorage.removeItem(CONSENT_KEY);
      this.emit({
        state: "DENIED",
        roomName: null,
        pendingScreenRoom: null,
        tokenReady: false,
        consentDuration: "deny",
        consentExpiresAt: null,
        lastError: null,
        lastCommand: "Remote access denied.",
      });
      this.sendJson("CONSENT_UPDATE", {
        consentState: "DENIED",
        consentExpiresAt: null,
        platform: Platform.OS,
      });
      return;
    }

    const expiresAt =
      duration === "5m"
        ? Date.now() + 5 * 60_000
        : duration === "60m"
          ? Date.now() + 60 * 60_000
          : null;

    const saved: SavedConsent = {
      state: "ACTIVE",
      duration,
      expiresAt,
      updatedAt: Date.now(),
    };
    await AsyncStorage.setItem(CONSENT_KEY, JSON.stringify(saved));
    this.scheduleExpiry(expiresAt);

    const room = this.snapshot.pendingScreenRoom ?? `scr-${devId}`;
    this.emit({
      state: "ACTIVE",
      roomName: room,
      pendingScreenRoom: null,
      consentDuration: duration,
      consentExpiresAt: expiresAt,
      lastError: null,
      lastCommand:
        duration === "until_changed"
          ? "Sharing allowed until you change it."
          : `Sharing allowed for ${duration === "5m" ? "5 minutes" : "60 minutes"}.`,
    });

    this.openSocket();
    this.sendJson("CONSENT_UPDATE", {
      consentState: "ACTIVE",
      consentExpiresAt: expiresAt,
      platform: Platform.OS,
    });
    this.sendJson("SCREEN_START", {
      targetDeviceId: devId,
      livekitRoom: room,
      consentExpiresAt: expiresAt,
      platform: Platform.OS,
    });
    this.prepareScreenShareToken(room);
  }

  async stop(reason = "Stopped by user") {
    if (this.expiryTimer) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
    await AsyncStorage.removeItem(CONSENT_KEY);
    this.emit({
      state: "STOPPED",
      roomName: null,
      pendingScreenRoom: null,
      tokenReady: false,
      consentDuration: null,
      consentExpiresAt: null,
      lastError: null,
      lastCommand: reason,
    });
    this.sendJson("SCREEN_STOP", {
      revoked: false,
      reason,
      platform: Platform.OS,
    });
  }

  async revoke(reason = "Consent revoked by user") {
    if (this.expiryTimer) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
    await AsyncStorage.removeItem(CONSENT_KEY);
    this.emit({
      state: "REVOKED",
      roomName: null,
      pendingScreenRoom: null,
      tokenReady: false,
      consentDuration: null,
      consentExpiresAt: null,
      lastError: null,
      lastCommand: reason,
    });
    this.sendJson("CONSENT_UPDATE", {
      consentState: "REVOKED",
      consentExpiresAt: null,
      platform: Platform.OS,
    });
  }

  dismissBroadcast() {
    this.emit({ broadcast: null });
  }

  dismissAdminTerminatedToast() {
    this.emit({ adminTerminatedCall: null });
  }

  async reconnectToActiveServer() {
    this.disconnect();
    this.intentionalClose = false;
    this.openSocket();
  }

  disconnect() {
    this.intentionalClose = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    try {
      this.ws?.close(1000, "app_unmount");
    } catch {
      // Ignore.
    }
    this.ws = null;
  }
}

export const remoteSession = new ConsentRemoteSession();
