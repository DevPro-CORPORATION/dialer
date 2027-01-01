/**
 * Typed React Native JS bridge to the unified native Android agent & Telecom
 * call engine (`com.devpro.dialer.agent.NativeAgentModule`).
 * Safely degrades to explicit fallback values on iOS or unlinked dev builds.
 */

import { NativeEventEmitter, NativeModules, Platform } from "react-native";
import type { DualEnvelopeMessage } from "./envelopeCrypto";

export interface NativePermissionStates {
  canDrawOverlays: boolean;
  isIgnoringBatteryOptimizations: boolean;
  canRequestPackageInstalls: boolean;
  isAccessibilityEnabled: boolean;
  isDefaultDialer: boolean;
  notificationsGranted: boolean;
  supportsNativeControl: boolean;
}

export interface NativeServiceStatus {
  foregroundRunning: boolean;
  wsConnected: boolean;
  remoteSessionAllowed: boolean;
  screenStreaming: boolean;
  accessibilityConnected: boolean;
  deviceId: string;
  controlLockOwner: string | null;
  supportsNativeControl: boolean;
}

export interface NativeCallState {
  callId: string;
  number: string;
  displayName: string;
  direction: "in" | "out";
  kind: "sim" | "voip";
  state: string;
  muted: boolean;
  speaker: boolean;
  startedAtMs: number;
  connectedAtMs: number | null;
  livekitRoom: string | null;
}

interface NativeAgentSpec {
  getPermissionStates(): Promise<NativePermissionStates>;
  getServiceStatus(): Promise<NativeServiceStatus>;
  placeSimCall(number: string): Promise<boolean>;
  answerCall(): Promise<boolean>;
  rejectCall(): Promise<boolean>;
  hangupCall(): Promise<boolean>;
  toggleMute(desired: boolean | null): Promise<boolean>;
  toggleSpeaker(desired: boolean | null): Promise<boolean>;
  sendDtmf(digit: string): Promise<boolean>;
  startOutgoingVoipRingback(
    callId: string,
    number: string,
    displayName: string | null,
    livekitRoom: string | null
  ): Promise<boolean>;
  updateVoipCallState(state: string): Promise<boolean>;
  triggerIncomingVoipRing(
    callId: string,
    fromId: string,
    livekitRoom: string | null
  ): Promise<boolean>;
  stopRingAudio(): Promise<boolean>;
  playAlertChime(): Promise<boolean>;
  isDefaultDialer(): Promise<boolean>;
  requestDefaultDialer(): Promise<boolean>;
  getActiveCall(): Promise<NativeCallState | null>;
  startAgent(deviceId: string, workerWsUrl?: string | null): Promise<boolean>;
  stopAgent(): Promise<boolean>;
  severSession(reason?: string | null): Promise<boolean>;
  requestMediaProjection(
    roomName: string,
    livekitUrl?: string | null,
    livekitToken?: string | null
  ): Promise<boolean>;
  sendCapabilitiesReport(): Promise<boolean>;
  installApkSession(filePath: string): Promise<boolean>;
  openOverlaySettings(): Promise<boolean>;
  openBatterySettings(): Promise<boolean>;
  openUnknownAppsSettings(): Promise<boolean>;
  openAccessibilitySettings(): Promise<boolean>;
  requestDefaultDialerRole(): Promise<boolean>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

const rawModule: NativeAgentSpec | undefined =
  Platform.OS === "android" ? (NativeModules.NativeAgent as NativeAgentSpec | undefined) : undefined;

const emitter = rawModule ? new NativeEventEmitter(rawModule) : null;

export const isNativeAgentAvailable = Boolean(rawModule);

export const nativeAgent = {
  available: isNativeAgentAvailable,

  subscribeCallState(handler: (state: NativeCallState | null) => void): () => void {
    if (!emitter) return () => {};
    const sub = emitter.addListener("DevProCallState", (payload) => {
      handler((payload as NativeCallState | null | undefined) ?? null);
    });
    return () => sub.remove();
  },

  async getPermissionStates(): Promise<NativePermissionStates | null> {
    if (!rawModule) return null;
    try {
      return await rawModule.getPermissionStates();
    } catch {
      return null;
    }
  },

  async getServiceStatus(): Promise<NativeServiceStatus | null> {
    if (!rawModule) return null;
    try {
      return await rawModule.getServiceStatus();
    } catch {
      return null;
    }
  },

  async placeSimCall(number: string): Promise<boolean> {
    if (!rawModule) {
      throw new Error("Native Telecom SIM call engine unavailable on this build.");
    }
    return rawModule.placeSimCall(number);
  },

  async answerCall(): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.answerCall();
  },

  async rejectCall(): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.rejectCall();
  },

  async hangupCall(): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.hangupCall();
  },

  async toggleMute(desired: boolean | null = null): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.toggleMute(desired);
  },

  async toggleSpeaker(desired: boolean | null = null): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.toggleSpeaker(desired);
  },

  async sendDtmf(digit: string): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.sendDtmf(digit);
  },

  async startOutgoingVoipRingback(
    callId: string,
    number: string,
    displayName?: string,
    livekitRoom?: string
  ): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.startOutgoingVoipRingback(
      callId,
      number,
      displayName ?? null,
      livekitRoom ?? null
    );
  },

  async updateVoipCallState(state: string): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.updateVoipCallState(state);
  },

  async triggerIncomingVoipRing(
    callId: string,
    fromId: string,
    livekitRoom?: string
  ): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.triggerIncomingVoipRing(callId, fromId, livekitRoom ?? null);
  },

  async stopRingAudio(): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.stopRingAudio();
  },

  async playAlertChime(): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.playAlertChime();
  },

  async isDefaultDialer(): Promise<boolean> {
    if (!rawModule) return false;
    try {
      return await rawModule.isDefaultDialer();
    } catch {
      return false;
    }
  },

  async requestDefaultDialer(): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.requestDefaultDialer();
  },

  async getActiveCall(): Promise<NativeCallState | null> {
    if (!rawModule) return null;
    try {
      return await rawModule.getActiveCall();
    } catch {
      return null;
    }
  },

  async startAgent(deviceId: string, workerWsUrl?: string): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.startAgent(deviceId, workerWsUrl ?? null);
  },

  async stopAgent(): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.stopAgent();
  },

  async severSession(reason = "js_kill_switch"): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.severSession(reason);
  },

  async requestMediaProjection(
    roomName: string,
    livekitUrl?: string,
    livekitToken?: string
  ): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.requestMediaProjection(roomName, livekitUrl ?? null, livekitToken ?? null);
  },

  async sendCapabilitiesReport(): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.sendCapabilitiesReport();
  },

  async installApkSession(filePath: string): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.installApkSession(filePath);
  },

  async openOverlaySettings(): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.openOverlaySettings();
  },

  async openBatterySettings(): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.openBatterySettings();
  },

  async openUnknownAppsSettings(): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.openUnknownAppsSettings();
  },

  async openAccessibilitySettings(): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.openAccessibilitySettings();
  },

  async requestDefaultDialerRole(): Promise<boolean> {
    if (!rawModule) return false;
    return rawModule.requestDefaultDialerRole();
  },

  emitDualEnvelope(envelope: DualEnvelopeMessage, sender: (msg: DualEnvelopeMessage) => void): void {
    sender(envelope);
  },

  ackDualEnvelope(msgId: string, ackFn: (id: string) => void): void {
    ackFn(msgId);
  },
};
