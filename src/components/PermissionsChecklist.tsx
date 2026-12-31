import React, { useCallback, useEffect, useState } from "react";
import {
  AppState,
  Linking,
  PermissionsAndroid,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import * as IntentLauncher from "expo-intent-launcher";
import { nativeAgent } from "../services/nativeAgent";
import { Colors } from "../theme";

const ANDROID_PKG = "com.devpro.dialer";

type PermKey =
  | "contacts"
  | "callLog"
  | "phone"
  | "phoneState"
  | "audio"
  | "camera"
  | "notifications"
  | "defaultDialer"
  | "overlay"
  | "battery"
  | "installUnknown"
  | "accessibility"
  | "mediaProjection";
type PermStatus = "granted" | "denied" | "needs_settings" | "prompt_required" | "unsupported";

interface PermRow {
  key: PermKey;
  label: string;
  desc: string;
  status: PermStatus;
  kind: "runtime" | "special";
}

export function PermissionsChecklist() {
  const [rows, setRows] = useState<PermRow[]>([]);

  const refresh = useCallback(async () => {
    if (Platform.OS !== "android") {
      setRows([
        { key: "audio", label: "Microphone (VoIP Calls)", desc: "Declared in Info.plist; prompts on first call.", status: "prompt_required", kind: "runtime" },
        { key: "mediaProjection", label: "Background Screen Control", desc: "Unsupported on iOS due to OS sandbox.", status: "unsupported", kind: "special" },
      ]);
      return;
    }

    const contacts = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_CONTACTS);
    const callLog = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_CALL_LOG);
    const phone = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.CALL_PHONE);
    const phoneState = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE);
    const audio = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
    const camera = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.CAMERA);
    let notif = true;
    const sdkInt = typeof Platform.Version === "number" ? Platform.Version : Number(Platform.Version);
    if (sdkInt >= 33 && PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS) {
      notif = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    }
    const nativeStates = await nativeAgent.getPermissionStates();
    if (nativeStates) {
      nativeAgent.sendCapabilitiesReport().catch(() => {});
    }

    setRows([
      { key: "contacts", label: "Contacts (READ_CONTACTS)", desc: "Sync names & T9 search.", status: contacts ? "granted" : "denied", kind: "runtime" },
      { key: "callLog", label: "Call Log (READ_CALL_LOG)", desc: "Show Recents & missed count.", status: callLog ? "granted" : "denied", kind: "runtime" },
      { key: "phone", label: "Phone Calls (CALL_PHONE)", desc: "Place calls directly from dialpad.", status: phone ? "granted" : "denied", kind: "runtime" },
      { key: "phoneState", label: "Phone State (READ_PHONE_STATE)", desc: "Track call/SIM state.", status: phoneState ? "granted" : "denied", kind: "runtime" },
      { key: "audio", label: "Microphone (RECORD_AUDIO)", desc: "VoIP Opus voice calls.", status: audio ? "granted" : "denied", kind: "runtime" },
      { key: "camera", label: "Camera (CAMERA)", desc: "Optional video calls.", status: camera ? "granted" : "denied", kind: "runtime" },
      { key: "notifications", label: "Notifications (POST_NOTIFICATIONS)", desc: "Foreground call & session alerts.", status: notif ? "granted" : "denied", kind: "runtime" },
      {
        key: "defaultDialer",
        label: "Default Dialer (ROLE_DIALER)",
        desc: "Set as system Phone app in Default Apps.",
        status: nativeStates?.isDefaultDialer ? "granted" : "needs_settings",
        kind: "special",
      },
      {
        key: "overlay",
        label: "Display Over Other Apps",
        desc: "Full-screen incoming call UI.",
        status: nativeStates?.canDrawOverlays ? "granted" : "needs_settings",
        kind: "special",
      },
      {
        key: "battery",
        label: "Unrestricted Battery",
        desc: "Keeps call socket alive on lock screen.",
        status: nativeStates?.isIgnoringBatteryOptimizations ? "granted" : "needs_settings",
        kind: "special",
      },
      {
        key: "installUnknown",
        label: "Install Unknown Apps",
        desc: "Signed in-app PackageInstaller OTA updates.",
        status: nativeStates?.canRequestPackageInstalls ? "granted" : "needs_settings",
        kind: "special",
      },
      {
        key: "accessibility",
        label: "Accessibility Service",
        desc: "Voluntary remote touch & nav control. If greyed out on Android 13–15: App Info → 3-dot menu → Allow restricted settings.",
        status: nativeStates?.isAccessibilityEnabled ? "granted" : "needs_settings",
        kind: "special",
      },
      { key: "mediaProjection", label: "Screen Share (MediaProjection)", desc: "Prompts OS confirmation per session.", status: "prompt_required", kind: "special" },
    ]);
  }, []);

  useEffect(() => {
    refresh();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  const requestRuntimeKey = async (key: PermKey) => {
    if (Platform.OS !== "android") return;
    const map: Record<string, typeof PermissionsAndroid.PERMISSIONS[keyof typeof PermissionsAndroid.PERMISSIONS]> = {
      contacts: PermissionsAndroid.PERMISSIONS.READ_CONTACTS,
      callLog: PermissionsAndroid.PERMISSIONS.READ_CALL_LOG,
      phone: PermissionsAndroid.PERMISSIONS.CALL_PHONE,
      phoneState: PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE,
      audio: PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      camera: PermissionsAndroid.PERMISSIONS.CAMERA,
      notifications: PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    };
    const perm = map[key];
    if (perm) await PermissionsAndroid.request(perm);
    refresh();
  };

  const openSpecialIntent = async (key: PermKey) => {
    if (Platform.OS !== "android") {
      Linking.openSettings();
      return;
    }
    try {
      switch (key) {
        case "defaultDialer":
          if (await nativeAgent.requestDefaultDialerRole()) return;
          await IntentLauncher.startActivityAsync("android.settings.MANAGE_DEFAULT_APPS_SETTINGS");
          return;
        case "overlay":
          if (await nativeAgent.openOverlaySettings()) return;
          await IntentLauncher.startActivityAsync("android.settings.action.MANAGE_OVERLAY_PERMISSION", {
            data: `package:${ANDROID_PKG}`,
          });
          return;
        case "battery":
          if (await nativeAgent.openBatterySettings()) return;
          await IntentLauncher.startActivityAsync("android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS", {
            data: `package:${ANDROID_PKG}`,
          });
          return;
        case "installUnknown":
          if (await nativeAgent.openUnknownAppsSettings()) return;
          await IntentLauncher.startActivityAsync("android.settings.MANAGE_UNKNOWN_APP_SOURCES", {
            data: `package:${ANDROID_PKG}`,
          });
          return;
        case "accessibility":
          if (await nativeAgent.openAccessibilitySettings()) return;
          await IntentLauncher.startActivityAsync("android.settings.ACCESSIBILITY_SETTINGS");
          return;
        default:
          await Linking.openSettings();
      }
    } catch {
      Linking.openSettings();
    }
  };

  const grantNextMissing = async () => {
    if (Platform.OS !== "android") {
      Linking.openSettings();
      return;
    }
    const nextRuntime = rows.find((r) => r.kind === "runtime" && r.status === "denied");
    if (nextRuntime) {
      await requestRuntimeKey(nextRuntime.key);
      return;
    }
    const nextSpecial = rows.find((r) => r.kind === "special" && r.status === "needs_settings");
    if (nextSpecial) {
      await openSpecialIntent(nextSpecial.key);
      return;
    }
    Linking.openSettings();
  };

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>PERMISSIONS SETUP</Text>
        <TouchableOpacity onPress={refresh}>
          <Text style={styles.link}>Refresh</Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity style={styles.grantAllBtn} onPress={grantNextMissing}>
        <Text style={styles.grantAllText}>Grant Next Missing</Text>
      </TouchableOpacity>

      {rows.map((r) => (
        <View key={r.key} style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>{r.label}</Text>
            <Text style={styles.desc}>{r.desc}</Text>
          </View>
          {r.status === "granted" ? (
            <Text style={[styles.badge, { color: Colors.green, borderColor: Colors.green }]}>
              Granted
            </Text>
          ) : r.status === "unsupported" ? (
            <Text style={[styles.badge, { color: Colors.textSecondary, borderColor: Colors.border }]}>
              iOS Limit
            </Text>
          ) : r.status === "prompt_required" ? (
            <Text style={[styles.badge, { color: Colors.blue, borderColor: Colors.blue }]}>
              Per Session
            </Text>
          ) : (
            <TouchableOpacity
              style={styles.btn}
              onPress={() => (r.kind === "special" ? openSpecialIntent(r.key) : requestRuntimeKey(r.key))}
            >
              <Text style={styles.btnText}>{r.status === "needs_settings" ? "Settings" : "Allow"}</Text>
            </TouchableOpacity>
          )}
        </View>
      ))}
      <TouchableOpacity style={styles.settingsBtn} onPress={() => Linking.openSettings()}>
        <Text style={styles.link}>Open System Settings</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: Colors.surface,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { color: Colors.blue, fontSize: 11, fontWeight: "700", letterSpacing: 1.2 },
  grantAllBtn: { backgroundColor: Colors.blue, paddingVertical: 10, borderRadius: 10, alignItems: "center" },
  grantAllText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  label: { color: Colors.textPrimary, fontSize: 13, fontWeight: "600" },
  desc: { color: Colors.textSecondary, fontSize: 11, marginTop: 2 },
  badge: { fontSize: 10, fontWeight: "600", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1, overflow: "hidden" },
  btn: { backgroundColor: Colors.elevated, borderColor: Colors.blue, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 },
  btnText: { color: Colors.blue, fontSize: 11, fontWeight: "600" },
  settingsBtn: { marginTop: 4, paddingVertical: 8, alignItems: "center", borderRadius: 8, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.elevated },
  link: { color: Colors.blue, fontSize: 12, fontWeight: "600" },
});
