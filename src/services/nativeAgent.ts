/**
 * Typed React Native JS bridge to the unified native Android agent
 * (`com.devpro.dialer.agent.NativeAgentModule`).
 * Safely degrades to explicit fallback values on iOS or unlinked dev builds.
 */

import { NativeModules, Platform } from "react-native";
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

interface NativeAgentSpec {
  getPermissionStates(): Promise<NativePermissionStates>;
  getServiceStatus(): Promise<NativeServiceStatus>;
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
}

const rawModule: NativeAgentSpec | undefined =
  Platform.OS === "android" ? (NativeModules.NativeAgent as NativeAgentSpec | undefined) : undefined;

export const isNativeAgentAvailable = Boolean(rawModule);

export const nativeAgent = {
  available: isNativeAgentAvailable,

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
