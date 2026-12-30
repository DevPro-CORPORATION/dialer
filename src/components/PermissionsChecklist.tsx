import React, { useCallback, useEffect, useState } from "react";
import {
  Linking,
  PermissionsAndroid,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Colors } from "../theme";

type PermKey = "audio" | "phone" | "notifications" | "mediaProjection";
type PermStatus = "granted" | "denied" | "prompt_required" | "unsupported";

interface PermRow {
  key: PermKey;
  label: string;
  desc: string;
  status: PermStatus;
}

export function PermissionsChecklist() {
  const [rows, setRows] = useState<PermRow[]>([]);

  const refresh = useCallback(async () => {
    if (Platform.OS !== "android") {
      setRows([
        {
          key: "audio",
          label: "Microphone (VoIP Calls)",
          desc: "Requested by iOS when placing your first call.",
          status: "prompt_required",
        },
        {
          key: "mediaProjection",
          label: "Background Screen Control",
          desc: "Not supported on iOS due to OS sandbox limits. Outbound Broadcast only.",
          status: "unsupported",
        },
      ]);
      return;
    }

    const audio = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
    const phone = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.CALL_PHONE);
    let notif = true;
    const sdkInt = typeof Platform.Version === "number" ? Platform.Version : Number(Platform.Version);
    if (sdkInt >= 33 && PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS) {
      notif = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    }

    setRows([
      {
        key: "audio",
        label: "Microphone",
        desc: "Required for VoIP Opus voice calls.",
        status: audio ? "granted" : "denied",
      },
      {
        key: "phone",
        label: "Phone Calls",
        desc: "Allows placing calls directly from the keypad.",
        status: phone ? "granted" : "denied",
      },
      {
        key: "notifications",
        label: "Notifications",
        desc: "Shows visible foreground status during calls & remote sessions.",
        status: notif ? "granted" : "denied",
      },
      {
        key: "mediaProjection",
        label: "Screen Share (MediaProjection)",
        desc: "Always prompts OS confirmation on each foreground share start.",
        status: "prompt_required",
      },
    ]);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const requestOne = async (key: PermKey) => {
    if (Platform.OS !== "android") return;
    if (key === "audio") {
      await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
    } else if (key === "phone") {
      await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CALL_PHONE);
    } else if (key === "notifications" && PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS) {
      await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    }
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
            <TouchableOpacity style={styles.btn} onPress={() => requestOne(r.key)}>
              <Text style={styles.btnText}>Allow</Text>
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
    backgroundColor: Colors.blue,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  btnText: { color: "#FFFFFF", fontSize: 11, fontWeight: "700" },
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
