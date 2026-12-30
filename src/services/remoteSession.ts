/**
 * Consent-based remote screen sharing, presence, timed consent memory, and
 * real-time relay messaging for DevPro Dialer.
 *
 * Security invariants:
 * - Zero secrets, private keys, or admin elevation logic exist in this public module.
 * - Remote screen capture ALWAYS requires explicit user confirmation first.
 * - Re-granting consent transitions cleanly from IDLE / STOPPED / REVOKED / DENIED
 *   back to ACTIVE (never sticks on REVOKED).
 * - Users can immediately terminate and revoke consent with one tap.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import { API_BASE } from "../theme";
import type { RelayMessage } from "./messages";

export type RemoteSessionState = "IDLE" | "ACTIVE" | "STOPPED" | "REVOKED" | "DENIED" | "ERROR";
export type ConsentDuration = "5m" | "60m" | "until_changed" | "deny";

export interface SavedConsent {
  state: "ACTIVE" | "DENIED" | "REVOKED" | "STOPPED";
  duration: ConsentDuration;
  expiresAt: number | null; // null when "until_changed"
  updatedAt: number;
}

export interface RemoteSessionSnapshot {
  state: RemoteSessionState;
  wsConnected: boolean;
  deviceId: string | null;
  roomName: string | null;
  consentDuration: ConsentDuration | null;
  consentExpiresAt: number | null;
  lastError: string | null;
  lastCommand: string | null;
}

const CONSENT_KEY = "dialer:consent:v2";
const DEVICE_ID_KEY = "dialer:deviceId";
const WS_ENDPOINT = API_BASE.replace(/^https:\/\//, "wss://").replace(/^http:\/\//, "ws://") + "/ws";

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
    consentDuration: null,
    consentExpiresAt: null,
    lastError: null,
    lastCommand: null,
  };
  private listeners = new Set<(s: RemoteSessionSnapshot) => void>();
  private messageListeners = new Set<(msg: RelayMessage) => void>();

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
        // Ignore transient send error; reconnect handles recovery.
      }
    }
  }

  /**
   * Initializes presence socket & restores any unexpired saved consent choice.
   */
  async connect(preferredIdentity?: string | null) {
    const devId = await getOrCreateDeviceId(preferredIdentity);
    this.deviceId = devId;
    this.label = preferredIdentity ? `${preferredIdentity} (${Platform.OS})` : `DevPro Dialer (${Platform.OS})`;
    this.intentionalClose = false;

    // Restore valid saved consent (never resurrects expired or revoked entries).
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
    const socket = new WebSocket(`${WS_ENDPOINT}?${qs.toString()}`);
    this.ws = socket;

    socket.onopen = () => {
      this.emit({ wsConnected: true, lastError: null });
      // Report current presence and unexpired consent state cleanly on every connect/reconnect.
      const isConsentValid =
        this.snapshot.state === "ACTIVE" &&
        (this.snapshot.consentExpiresAt === null ||
          this.snapshot.consentExpiresAt > Date.now());
      this.sendJson("DIALER_HELLO", {
        platform: Platform.OS,
        label: this.label,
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
          if (serverState === "ACTIVE" || serverState === "IDLE" || serverState === "STOPPED" || serverState === "REVOKED" || serverState === "DENIED") {
            this.emit({ state: serverState as RemoteSessionState });
          }
          return;
        }
        if (this.snapshot.state !== "ACTIVE") return;
        switch (msg.type) {
          case "SCREEN_STOP":
            this.stop("Stopped by remote admin");
            break;
          case "TOUCH_INPUT":
            this.emit({
              lastCommand: `TOUCH_INPUT ${String(msg.payload?.action ?? "tap")} (${String(msg.payload?.xNorm ?? 0)}, ${String(msg.payload?.yNorm ?? 0)})`,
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
      } catch {
        // Ignore malformed payload cleanly.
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

  /**
   * Grants or denies remote share/touch consent with timed memory.
   * Cleanly transitions from IDLE, STOPPED, REVOKED, or DENIED back to ACTIVE.
   */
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

    // Clear any prior REVOKED/STOPPED/ERROR status cleanly when re-granting.
    const room = `scr-${devId}`;
    this.emit({
      state: "ACTIVE",
      roomName: room,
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
