import React from "react";
import {
  Modal,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { PermissionsChecklist } from "./PermissionsChecklist";
import { type LayoutMode } from "../services/phoneStore";
import { formatRemainingConsent, type RemoteSessionSnapshot } from "../services/remoteSession";
import { type UpdateCheckResult } from "../services/updater";
import { APP_VERSION, Colors } from "../theme";

interface Props {
  visible: boolean;
  onClose: () => void;
  layoutMode: LayoutMode;
  onChangeLayout: (mode: LayoutMode) => void;
  deviceId: string;
  identity: string | null;
  healthText: string;
  onCheckHealth: () => void;
  remoteSnap: RemoteSessionSnapshot;
  tick: number;
  onPromptConsent: () => void;
  onRevokeConsent: () => void;
  pairCodeInput: string;
  onChangePairCode: (v: string) => void;
  pairBusy: boolean;
  pairStatus: string | null;
  onClaimPair: () => void;
  updateInfo: UpdateCheckResult | null;
  updateBusy: boolean;
  updateInstalling: boolean;
  updateProgress: number | null;
  updateNote: string | null;
  updateError: string | null;
  onCheckUpdate: () => void;
  onInstallUpdate: () => void;
  onManualDownload: () => void;
}

export function VoipSettingsModal({
  visible,
  onClose,
  layoutMode,
  onChangeLayout,
  deviceId,
  identity,
  healthText,
  onCheckHealth,
  remoteSnap,
  tick,
  onPromptConsent,
  onRevokeConsent,
  pairCodeInput,
  onChangePairCode,
  pairBusy,
  pairStatus,
  onClaimPair,
  updateInfo,
  updateBusy,
  updateInstalling,
  updateProgress,
  updateNote,
  updateError,
  onCheckUpdate,
  onInstallUpdate,
  onManualDownload,
}: Props) {
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={styles.root}>
        <View style={styles.topBar}>
          <Text style={styles.title}>VoIP Settings</Text>
          <TouchableOpacity onPress={onClose}>
            <Text style={styles.done}>Done</Text>
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.body}>
          {/* Layout Mode Switcher */}
          <View style={styles.card}>
            <Text style={styles.eyebrow}>NAVIGATION LAYOUT</Text>
            <View style={styles.segRow}>
              {(["classic", "unified"] as LayoutMode[]).map((m) => (
                <TouchableOpacity
                  key={m}
                  onPress={() => onChangeLayout(m)}
                  style={[styles.segBtn, layoutMode === m ? styles.segActive : null]}
                >
                  <Text style={[styles.segText, layoutMode === m ? { color: "#FFFFFF" } : null]}>
                    {m === "classic" ? "Classic (5 Tabs)" : "Unified (Calls)"}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={styles.muted}>
              Hidden access: dial *#*#8647#*#* (or *#8647#) or long-press Keypad / Recents header for 3s.
            </Text>
          </View>

          {/* Identity & Health */}
          <View style={styles.card}>
            <Text style={styles.eyebrow}>NODE &amp; RELAY</Text>
            <Text style={styles.rowText}>App Version: v{APP_VERSION}</Text>
            <Text style={styles.rowText}>Package: com.devpro.dialer (Unified APK)</Text>
            <Text style={styles.rowText}>Wire / Node ID: {identity ?? (deviceId || "—")}</Text>
            <Text style={styles.rowText}>Screen Room: scr-{identity ?? (deviceId || "—")}</Text>
            <Text style={styles.rowText}>Server: {healthText}</Text>
            <Text style={styles.rowText}>
              WebSocket: {remoteSnap.wsConnected ? "Connected" : "Reconnecting"}
            </Text>
            <TouchableOpacity style={styles.secondaryBtn} onPress={onCheckHealth}>
              <Text style={styles.blueText}>Check Server Health</Text>
            </TouchableOpacity>
          </View>

          {/* Pairing Code */}
          <View style={styles.card}>
            <Text style={styles.eyebrow}>PAIR WITH ADMIN CONSOLE</Text>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <TextInput
                value={pairCodeInput}
                onChangeText={onChangePairCode}
                autoCapitalize="characters"
                placeholder="6-char pairing code"
                placeholderTextColor={Colors.textSecondary}
                style={[styles.input, { flex: 1 }]}
              />
              <TouchableOpacity
                disabled={pairBusy || pairCodeInput.trim().length < 4}
                style={[styles.primaryBtn, pairCodeInput.trim().length < 4 ? { opacity: 0.45 } : null]}
                onPress={onClaimPair}
              >
                <Text style={styles.btnText}>{pairBusy ? "…" : "Pair"}</Text>
              </TouchableOpacity>
            </View>
            {pairStatus ? <Text style={styles.blueText}>{pairStatus}</Text> : null}
          </View>

          {/* Remote Session Consent */}
          <View style={[styles.card, remoteSnap.state === "ACTIVE" ? { borderColor: Colors.green } : null]}>
            <Text style={styles.eyebrow}>REMOTE SESSION · {remoteSnap.state}</Text>
            {remoteSnap.state === "ACTIVE" ? (
              <Text style={{ color: Colors.green, fontSize: 12, fontWeight: "600" }}>
                {formatRemainingConsent(remoteSnap.consentExpiresAt, tick)}
              </Text>
            ) : null}
            <Text style={styles.muted}>
              {remoteSnap.lastError ?? remoteSnap.lastCommand ?? "Screen sharing is off."}
            </Text>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <TouchableOpacity style={[styles.secondaryBtn, { flex: 1 }]} onPress={onPromptConsent}>
                <Text style={styles.blueText}>
                  {remoteSnap.state === "ACTIVE" ? "Change Duration" : "Allow Remote Share"}
                </Text>
              </TouchableOpacity>
              {remoteSnap.state === "ACTIVE" ? (
                <TouchableOpacity style={[styles.primaryBtn, { backgroundColor: Colors.red }]} onPress={onRevokeConsent}>
                  <Text style={styles.btnText}>Revoke</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>

          {/* Permissions Onboarding Checklist */}
          <PermissionsChecklist />

          {/* App Updates */}
          <View style={styles.card}>
            <Text style={styles.eyebrow}>APP UPDATES</Text>
            <Text style={styles.rowText}>
              Current: v{APP_VERSION}
              {updateInfo ? ` · Latest: v${updateInfo.latestVersion}` : ""}
            </Text>
            {updateProgress !== null ? (
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${updateProgress}%` }]} />
              </View>
            ) : null}
            {updateNote ? <Text style={{ color: Colors.green, fontSize: 12 }}>{updateNote}</Text> : null}
            {updateError ? <Text style={{ color: Colors.red, fontSize: 12 }}>{updateError}</Text> : null}
            <TouchableOpacity disabled={updateBusy || updateInstalling} style={styles.secondaryBtn} onPress={onCheckUpdate}>
              <Text style={styles.blueText}>{updateBusy ? "Checking..." : "Check for Updates"}</Text>
            </TouchableOpacity>
            {updateInfo?.updateAvailable ? (
              <>
                <TouchableOpacity
                  disabled={updateInstalling}
                  style={[styles.primaryBtn, { backgroundColor: Colors.green, alignItems: "center" }]}
                  onPress={onInstallUpdate}
                >
                  <Text style={styles.btnText}>
                    {updateInstalling
                      ? "Downloading..."
                      : `Download & Install ${Platform.OS === "ios" ? "IPA" : "APK"} (v${updateInfo.latestVersion})`}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.secondaryBtn} onPress={onManualDownload}>
                  <Text style={styles.blueText}>Manual Download Fallback / Retry</Text>
                </TouchableOpacity>
              </>
            ) : null}
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.obsidian },
  topBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  title: { color: Colors.textPrimary, fontSize: 18, fontWeight: "700" },
  done: { color: Colors.blue, fontSize: 15, fontWeight: "600" },
  body: { padding: 16, gap: 12 },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    gap: 8,
  },
  eyebrow: { color: Colors.blue, fontSize: 11, fontWeight: "700", letterSpacing: 1.2 },
  rowText: { color: Colors.textPrimary, fontSize: 13 },
  muted: { color: Colors.textSecondary, fontSize: 12 },
  blueText: { color: Colors.blue, fontSize: 13, fontWeight: "600" },
  segRow: { flexDirection: "row", backgroundColor: Colors.elevated, borderRadius: 10, padding: 3, gap: 4 },
  segBtn: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: "center" },
  segActive: { backgroundColor: Colors.blue },
  segText: { color: Colors.textSecondary, fontSize: 12, fontWeight: "600" },
  input: {
    backgroundColor: Colors.elevated,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    color: Colors.textPrimary,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  primaryBtn: { backgroundColor: Colors.blue, borderRadius: 10, paddingHorizontal: 18, paddingVertical: 10, justifyContent: "center" },
  secondaryBtn: {
    backgroundColor: Colors.elevated,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    paddingVertical: 10,
    alignItems: "center",
  },
  btnText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  progressTrack: { height: 6, borderRadius: 3, backgroundColor: Colors.elevated, overflow: "hidden" },
  progressFill: { height: "100%", backgroundColor: Colors.blue },
});
