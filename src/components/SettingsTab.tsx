import React, { useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { PermissionsChecklist } from "./PermissionsChecklist";
import { DEFAULT_CLOUD_URL, type ServerInfo } from "../services/serverConfig";
import type { UpdateCheckResult } from "../services/updater";
import { APP_BUILD, APP_RELEASE_TAG, Colors } from "../theme";

interface Props {
  deviceId: string;
  identity: string | null;
  serverUrl: string;
  serverInfo: ServerInfo | null;
  wsConnected: boolean;
  isDefaultDialer: boolean;
  updateInfo: UpdateCheckResult | null;
  updateBusy: boolean;
  updateInstalling: boolean;
  updateProgress: number | null;
  updateNote: string | null;
  updateError: string | null;
  onSwitchServer: (url: string) => Promise<void>;
  onRequestDefaultDialer: () => void;
  onCheckUpdate: () => void;
  onInstallUpdate: () => void;
  onManualDownload: () => void;
  onOpenAdvanced: () => void;
}

export function SettingsTab({
  deviceId,
  identity,
  serverUrl,
  serverInfo,
  wsConnected,
  isDefaultDialer,
  updateInfo,
  updateBusy,
  updateInstalling,
  updateProgress,
  updateNote,
  updateError,
  onSwitchServer,
  onRequestDefaultDialer,
  onCheckUpdate,
  onInstallUpdate,
  onManualDownload,
  onOpenAdvanced,
}: Props) {
  const [urlDraft, setUrlDraft] = useState(serverUrl);
  const [switchBusy, setSwitchBusy] = useState(false);
  const [switchStatus, setSwitchStatus] = useState<string | null>(null);
  const [showPerms, setShowPerms] = useState(false);

  const handleApplyServer = async (target: string) => {
    setSwitchBusy(true);
    setSwitchStatus(null);
    try {
      await onSwitchServer(target);
      setUrlDraft(target);
      setSwitchStatus("Verified & connected.");
    } catch (err) {
      setSwitchStatus(err instanceof Error ? err.message : "Server verification failed.");
    } finally {
      setSwitchBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.body}>
      <Text style={styles.largeTitle}>Settings</Text>

      {/* Wire ID Card */}
      <View style={styles.card}>
        <Text style={styles.eyebrow}>IDENTITY &amp; WIRE ID</Text>
        <Text style={styles.primaryValue}>{identity ?? (deviceId || "Unpaired")}</Text>
        <Text style={styles.meta}>
          Build {APP_RELEASE_TAG} (#{APP_BUILD}) · WS {wsConnected ? "Connected" : "Standby"}
        </Text>
        <TouchableOpacity style={styles.secondaryBtn} onPress={onOpenAdvanced}>
          <Text style={styles.secondaryText}>Open Pairing, Consent &amp; Admin Relay</Text>
        </TouchableOpacity>
      </View>

      {/* Server Switcher (Cloud vs Self-Hosted) */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.eyebrow}>SERVER DEPLOYMENT</Text>
          <Text style={styles.modeBadge}>
            {serverInfo?.mode === "self-hosted" ? "SELF-HOSTED" : "CLOUD"}
          </Text>
        </View>
        {serverInfo ? (
          <Text style={styles.meta}>
            {serverInfo.serverName} · v{serverInfo.version}
          </Text>
        ) : null}
        <View style={styles.presetRow}>
          <TouchableOpacity
            style={[
              styles.presetBtn,
              urlDraft === DEFAULT_CLOUD_URL ? styles.presetActive : null,
            ]}
            onPress={() => handleApplyServer(DEFAULT_CLOUD_URL)}
          >
            <Text style={styles.presetText}>DevPro Cloud</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.presetBtn,
              urlDraft !== DEFAULT_CLOUD_URL ? styles.presetActive : null,
            ]}
            onPress={() => setUrlDraft("http://localhost:8787")}
          >
            <Text style={styles.presetText}>Self-Hosted</Text>
          </TouchableOpacity>
        </View>
        <TextInput
          value={urlDraft}
          onChangeText={setUrlDraft}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="https://voip.yourdomain.com"
          placeholderTextColor={Colors.textSecondary}
          style={styles.input}
        />
        <TouchableOpacity
          disabled={switchBusy}
          style={styles.goldBtn}
          onPress={() => handleApplyServer(urlDraft)}
        >
          <Text style={styles.goldBtnText}>
            {switchBusy ? "Verifying /api/server/info..." : "Verify & Switch Server"}
          </Text>
        </TouchableOpacity>
        {switchStatus ? <Text style={styles.meta}>{switchStatus}</Text> : null}
      </View>

      {/* Native SIM / Default Dialer Card */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.eyebrow}>CELLULAR / DEFAULT DIALER</Text>
          <Text style={[styles.statusPill, { color: isDefaultDialer ? Colors.green : Colors.amber }]}>
            {isDefaultDialer ? "DEFAULT" : "NOT SET"}
          </Text>
        </View>
        {!isDefaultDialer ? (
          <TouchableOpacity style={styles.goldBtn} onPress={onRequestDefaultDialer}>
            <Text style={styles.goldBtnText}>Set as Default Phone App (ROLE_DIALER)</Text>
          </TouchableOpacity>
        ) : (
          <Text style={styles.meta}>DevProInCallService handles physical SIM calls natively.</Text>
        )}
        <TouchableOpacity style={styles.secondaryBtn} onPress={() => setShowPerms((v) => !v)}>
          <Text style={styles.secondaryText}>
            {showPerms ? "Hide Permissions Checklist" : "Show Permissions Checklist"}
          </Text>
        </TouchableOpacity>
      </View>

      {showPerms ? <PermissionsChecklist /> : null}

      {/* App Updates Card */}
      <View style={styles.card}>
        <Text style={styles.eyebrow}>APP UPDATES</Text>
        <Text style={styles.meta}>
          Installed: {APP_RELEASE_TAG} (#{APP_BUILD})
          {updateInfo ? ` · Latest: ${updateInfo.releaseTag} (#${updateInfo.remoteBuild})` : ""}
        </Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <TouchableOpacity style={[styles.secondaryBtn, { flex: 1 }]} onPress={onCheckUpdate} disabled={updateBusy}>
            <Text style={styles.secondaryText}>{updateBusy ? "Checking..." : "Check"}</Text>
          </TouchableOpacity>
          {updateInfo?.updateAvailable ? (
            <TouchableOpacity style={[styles.goldBtn, { flex: 1 }]} onPress={onInstallUpdate} disabled={updateInstalling}>
              <Text style={styles.goldBtnText}>
                {updateInstalling ? `${updateProgress ?? 0}%` : "Install Update"}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
        {updateInfo?.updateAvailable ? (
          <TouchableOpacity onPress={onManualDownload}>
            <Text style={styles.link}>Manual APK Download</Text>
          </TouchableOpacity>
        ) : null}
        {updateNote ? <Text style={styles.meta}>{updateNote}</Text> : null}
        {updateError ? <Text style={styles.errText}>{updateError}</Text> : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 32, gap: 12 },
  largeTitle: { color: Colors.textPrimary, fontSize: 32, fontWeight: "700", marginBottom: 2 },
  card: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 18,
    padding: 15,
    gap: 9,
  },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  eyebrow: { color: Colors.gold, fontSize: 10, fontWeight: "700", letterSpacing: 1.4 },
  modeBadge: {
    color: Colors.gold,
    fontSize: 9,
    fontWeight: "700",
    borderWidth: 1,
    borderColor: Colors.goldBorder,
    backgroundColor: Colors.goldSoft,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: "hidden",
  },
  statusPill: { fontSize: 10, fontWeight: "700", letterSpacing: 0.8 },
  primaryValue: { color: Colors.textPrimary, fontSize: 16, fontWeight: "600" },
  meta: { color: Colors.textSecondary, fontSize: 11 },
  errText: { color: Colors.red, fontSize: 11 },
  presetRow: { flexDirection: "row", gap: 8 },
  presetBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.02)",
  },
  presetActive: { borderColor: Colors.goldBorder, backgroundColor: Colors.goldSoft },
  presetText: { color: Colors.textPrimary, fontSize: 12, fontWeight: "600" },
  input: {
    backgroundColor: "rgba(0,0,0,0.4)",
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: Colors.textPrimary,
    fontSize: 12,
  },
  goldBtn: {
    backgroundColor: Colors.gold,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  goldBtnText: { color: "#0a0a0c", fontSize: 12, fontWeight: "700" },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.elevated,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: "center",
  },
  secondaryText: { color: Colors.textPrimary, fontSize: 12, fontWeight: "600" },
  link: { color: Colors.gold, fontSize: 11, fontWeight: "600", textAlign: "center" },
});
