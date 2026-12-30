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
import { Colors } from "../theme";

type PermKey =
  | "audio"
  | "camera"
  | "phone"
  | "phoneState"
  | "notifications"
  | "battery"
  | "overlay"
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
  settingsUrl?: string;
}

export function PermissionsChecklist() {
  const [rows, setRows] = useState<PermRow[]>([]);

  const refresh = useCallback(async () => {
    if (Platform.OS !== "android") {
      setRows([
        {
          key: "audio",
          label: "Microphone (VoIP Calls)",
          desc: "Declared in Info.plist; iOS prompts on first call.",
          status: "prompt_required",
          kind: "runtime",
        },
        {
          key: "mediaProjection",
          label: "Background Screen Control",
          desc: "Unsupported on iOS due to OS sandbox limits. Outbound Broadcast only.",
          status: "unsupported",
          kind: "special",
        },
      ]);
      return;
    }

    const audio = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
    const camera = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.CAMERA);
    const phone = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.CALL_PHONE);
    const phoneState = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE);
    let notif = true;
    const sdkInt = typeof Platform.Version === "number" ? Platform.Version : Number(Platform.Version);
    if (sdkInt >= 33 && PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS) {
      notif = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    }

    setRows([
      { key: "audio", label: "Microphone", desc: "VoIP Opus voice calls.", status: audio ? "granted" : "denied", kind: "runtime" },
      { key: "camera", label: "Camera", desc: "Optional video calls.", status: camera ? "granted" : "denied", kind: "runtime" },
      { key: "phone", label: "Phone Calls", desc: "Place calls directly from dialpad.", status: phone ? "granted" : "denied", kind: "runtime" },
      { key: "phoneState", label: "Phone State", desc: "Call state tracking.", status: phoneState ? "granted" : "denied", kind: "runtime" },
      { key: "notifications", label: "Notifications", desc: "Visible foreground service & call alerts.", status: notif ? "granted" : "denied", kind: "runtime" },
      { key: "battery", label: "Unrestricted Battery", desc: "Keeps call socket alive on lock screen.", status: "needs_settings", kind: "special" },
      { key: "overlay", label: "Display Over Other Apps", desc: "Full-screen incoming call UI.", status: "needs_settings", kind: "special" },
      { key: "installUnknown", label: "Install Unknown Apps", desc: "Required for signed in-app APK updates.", status: "needs_settings", kind: "special" },
      { key: "accessibility", label: "Accessibility Service", desc: "Only needed on VOIP Agent for touch control.", status: "needs_settings", kind: "special" },
      { key: "mediaProjection", label: "Screen Share (MediaProjection)", desc: "Prompts OS confirmation per foreground session.", status: "prompt_required", kind: "special" },
    ]);
  }, []);

  useEffect(() => {
    refresh();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  const grantAllRemaining = async () => {
    if (Platform.OS !== "android") {
      Linking.openSettings();
      return;
    }
    const sdkInt = typeof Platform.Version === "number" ? Platform.Version : Number(Platform.Version);
    const toRequest: Array<typeof PermissionsAndroid.PERMISSIONS[keyof typeof PermissionsAndroid.PERMISSIONS]> = [
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      PermissionsAndroid.PERMISSIONS.CAMERA,
      PermissionsAndroid.PERMISSIONS.CALL_PHONE,
      PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE,
    ];
    if (sdkInt >= 33 && PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS) {
      toRequest.push(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    }
    await PermissionsAndroid.requestMultiple(toRequest);
    refresh();
  };

  const handleRowAction = async (r: PermRow) => {
    if (r.kind === "special") {
      Linking.openSettings();
      return;
    }
    if (Platform.OS !== "android") return;
    const map: Record<string, typeof PermissionsAndroid.PERMISSIONS[keyof typeof PermissionsAndroid.PERMISSIONS]> = {
      audio: PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      camera: PermissionsAndroid.PERMISSIONS.CAMERA,
      phone: PermissionsAndroid.PERMISSIONS.CALL_PHONE,
      phoneState: PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE,
      notifications: PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    };
    const perm = map[r.key];
    if (perm) await PermissionsAndroid.request(perm);
    refresh();
  };

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>PERMISSIONS SETUP</Text>
        <TouchableOpacity onPress={refresh}>
          <Text style={styles.link}>Refresh</Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity style={styles.grantAllBtn} onPress={grantAllRemaining}>
        <Text style={styles.grantAllText}>Grant All Remaining</Text>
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
            <TouchableOpacity style={styles.btn} onPress={() => handleRowAction(r)}>
              <Text style={styles.btnText}>
                {r.status === "needs_settings" ? "Settings" : "Allow"}
              </Text>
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
  grantAllBtn: {
    backgroundColor: Colors.blue,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: "center",
  },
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
  badge: {
    fontSize: 10,
    fontWeight: "600",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    overflow: "hidden",
  },
  btn: {
    backgroundColor: Colors.elevated,
    borderColor: Colors.blue,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  btnText: { color: Colors.blue, fontSize: 11, fontWeight: "600" },
  settingsBtn: {
    marginTop: 4,
    paddingVertical: 8,
    alignItems: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.elevated,
  },
  link: { color: Colors.blue, fontSize: 12, fontWeight: "600" },
});
