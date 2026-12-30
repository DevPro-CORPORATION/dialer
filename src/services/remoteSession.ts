/**
 * Consent-based remote screen sharing & control signaling for DevPro Dialer.
 *
 * Security invariants:
 * - Zero secrets, private keys, or admin elevation logic exist in this public module.
 * - Remote screen capture ALWAYS requires explicit user confirmation first.
 * - Users can immediately terminate sharing/control with one tap ("Stop Sharing").
 */

import { API_BASE } from "../theme";

export type RemoteSessionState = "IDLE" | "AWAITING_CONSENT" | "CONNECTING" | "ACTIVE" | "ERROR";

export interface RemoteTouchCommand {
  action: "tap" | "long_press" | "swipe";
  xNorm: number;
  yNorm: number;
  endXNorm?: number;
  endYNorm?: number;
  durationMs?: number;
}

export interface RemoteSessionSnapshot {
  state: RemoteSessionState;
  roomName: string | null;
  controllerId: string | null;
  controlEnabled: boolean;
  lastError: string | null;
  lastCommand: string | null;
}

const WS_ENDPOINT = API_BASE.replace(/^https:\/\//, "wss://").replace(/^http:\/\//, "ws://") + "/ws";

export class ConsentRemoteSession {
  private ws: WebSocket | null = null;
  private snapshot: RemoteSessionSnapshot = {
    state: "IDLE",
    roomName: null,
    controllerId: null,
    controlEnabled: false,
    lastError: null,
    lastCommand: null,
  };
  private listener: ((s: RemoteSessionSnapshot) => void) | null = null;

  subscribe(fn: (s: RemoteSessionSnapshot) => void): () => void {
    this.listener = fn;
    fn({ ...this.snapshot });
    return () => {
      if (this.listener === fn) this.listener = null;
    };
  }

  private emit(patch: Partial<RemoteSessionSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listener?.({ ...this.snapshot });
  }

  requestConsent(controllerId: string, roomName: string) {
    this.emit({
      state: "AWAITING_CONSENT",
      controllerId,
      roomName,
      controlEnabled: false,
      lastError: null,
    });
  }

  /**
   * Starts sharing ONLY after the local user explicitly taps "Allow".
   * Connects to the LiveKit room / signaling socket using a short-lived room-locked session.
   */
  approveAndStart(deviceId: string, signedEnvelopeJson?: string) {
    const room = this.snapshot.roomName ?? `scr-${deviceId}`;
    this.emit({
      state: "CONNECTING",
      roomName: room,
      controlEnabled: true,
      lastError: null,
      lastCommand: `SCREEN_START (${room})`,
    });

    try {
      const socket = new WebSocket(`${WS_ENDPOINT}?deviceId=${encodeURIComponent(deviceId)}`);
      this.ws = socket;

      socket.onopen = () => {
        if (signedEnvelopeJson) {
          socket.send(signedEnvelopeJson);
        }
        this.emit({ state: "ACTIVE", lastCommand: "Sharing active — tap Stop Sharing anytime" });
      };

      socket.onmessage = (evt) => {
        try {
          const msg = JSON.parse(String(evt.data)) as { type?: string; payload?: Record<string, unknown> };
          if (!this.snapshot.controlEnabled) return;
          switch (msg.type) {
            case "SCREEN_STOP":
              this.stop("Stopped by remote peer");
              break;
            case "TOUCH_INPUT":
              this.emit({
                lastCommand: `TOUCH_INPUT ${String(msg.payload?.action ?? "tap")} (${String(msg.payload?.xNorm ?? 0)}, ${String(msg.payload?.yNorm ?? 0)})`,
              });
              break;
            case "CLIPBOARD_SYNC":
              this.emit({ lastCommand: `CLIPBOARD_SYNC (${String(msg.payload?.direction ?? "push")})` });
              break;
            default:
              break;
          }
        } catch {
          // Ignore malformed payloads cleanly.
        }
      };

      socket.onerror = () => {
        this.emit({ state: "ERROR", lastError: "Signaling connection error.", controlEnabled: false });
      };

      socket.onclose = () => {
        if (this.snapshot.state === "ACTIVE" || this.snapshot.state === "CONNECTING") {
          this.emit({ state: "IDLE", controlEnabled: false, roomName: null, controllerId: null });
        }
      };
    } catch (err) {
      this.emit({
        state: "ERROR",
        controlEnabled: false,
        lastError: err instanceof Error ? err.message : "Failed to start remote session.",
      });
    }
  }

  /**
   * Immediately terminates screen sharing, control acceptance, and signaling.
   */
  stop(reason = "Stopped by user") {
    try {
      this.ws?.close(1000, reason);
    } catch {
      // Ignore close race.
    }
    this.ws = null;
    this.emit({
      state: "IDLE",
      roomName: null,
      controllerId: null,
      controlEnabled: false,
      lastError: null,
      lastCommand: reason,
    });
  }
}

export const remoteSession = new ConsentRemoteSession();
