import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { TrustBadge } from "./src/components/TrustBadge";
import {
  remoteSession,
  type RemoteSessionSnapshot,
} from "./src/services/remoteSession";
import {
  checkForAppUpdate,
  type UpdateCheckResult,
} from "./src/services/updater";
import {
  checkWorkerHealth,
  getRecents,
  getSavedIdentity,
  lookupCallerId,
  pushRecent,
  registerPublicUser,
  reportCaller,
  type CallerIdResult,
  type RecentEntry,
} from "./src/services/callerId";
import { APP_VERSION, Colors } from "./src/theme";

type Tab = "keypad" | "recents" | "contacts" | "settings";
type CallScreen = "none" | "incoming" | "active";

const KEYS = [
  ["1", "2", "3"],
  ["4", "5", "6"],
  ["7", "8", "9"],
  ["*", "0", "#"],
];

export default function App() {
  const [identity, setIdentity] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("keypad");
  const [dialInput, setDialInput] = useState("");
  const [lookupResult, setLookupResult] = useState<CallerIdResult | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [reportBusy, setReportBusy] = useState(false);
  const [callScreen, setCallScreen] = useState<CallScreen>("none");
  const [activePeer, setActivePeer] = useState<CallerIdResult | null>(null);
  const [recents, setRecents] = useState<RecentEntry[]>([]);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  // Onboarding state
  const [inviteCode, setInviteCode] = useState("");
  const [secretPin, setSecretPin] = useState("");
  const [pubKeyInput, setPubKeyInput] = useState("");
  const [registerBusy, setRegisterBusy] = useState(false);

  // Settings health & updater state
  const [healthText, setHealthText] = useState("Not checked");
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [remoteSnap, setRemoteSnap] = useState<RemoteSessionSnapshot>({
    state: "IDLE",
    roomName: null,
    controllerId: null,
    controlEnabled: false,
    lastError: null,
    lastCommand: null,
  });

  useEffect(() => {
    getSavedIdentity().then(setIdentity);
    getRecents().then(setRecents);
    return remoteSession.subscribe(setRemoteSnap);
  }, []);

  const promptStartRemoteShare = () => {
    const devId = identity ?? "dialer-device";
    const room = `scr-${devId}`;
    remoteSession.requestConsent("mac-admin", room);
    Alert.alert(
      "Allow Remote Screen Share?",
      `Start sharing your screen and accepting touch/clipboard commands for room ${room}? You can tap Stop Sharing anytime.`,
      [
        { text: "Cancel", style: "cancel", onPress: () => remoteSession.stop("Consent declined") },
        { text: "Allow", onPress: () => remoteSession.approveAndStart(devId) },
      ]
    );
  };

  const runLookup = async (value: string) => {
    if (!value.trim()) {
      setLookupResult(null);
      return;
    }
    setLookupBusy(true);
    setStatusNote(null);
    try {
      const res = await lookupCallerId(value);
      setLookupResult(res);
    } finally {
      setLookupBusy(false);
    }
  };

  const handleReport = async (target: CallerIdResult, action: "spam" | "safe") => {
    setReportBusy(true);
    setStatusNote(null);
    try {
      const updated = await reportCaller(target.number, action, identity ?? undefined);
      setLookupResult((prev) => (prev?.number === updated.number ? updated : prev));
      setActivePeer((prev) => (prev?.number === updated.number ? updated : prev));
      setRecents((prev) =>
        prev.map((r) => (r.number === updated.number ? { ...r, callerId: updated } : r))
      );
      setStatusNote(action === "spam" ? "Spam report recorded." : "Marked as safe.");
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : "Could not submit report.");
    } finally {
      setReportBusy(false);
    }
  };

  const startCall = async (num: string, mode: CallScreen = "active") => {
    const trimmed = num.trim();
    if (!trimmed) return;
    const cid = await lookupCallerId(trimmed);
    setActivePeer(cid);
    setCallScreen(mode);
    const updated = await pushRecent({
      id: `${Date.now()}`,
      number: trimmed,
      direction: mode === "incoming" ? "in" : "out",
      ts: Date.now(),
      callerId: cid,
    });
    setRecents(updated);
  };

  const handleRegister = async () => {
    if (!inviteCode.trim() || secretPin.length < 6 || !pubKeyInput.trim()) {
      setStatusNote("Invite code, 6+ char PIN, and Ed25519 public key are required.");
      return;
    }
    setRegisterBusy(true);
    setStatusNote(null);
    try {
      const assigned = await registerPublicUser(inviteCode, secretPin, pubKeyInput.trim());
      setIdentity(assigned);
      setSecretPin("");
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : "Registration failed.");
    } finally {
      setRegisterBusy(false);
    }
  };

  const handleHealthCheck = async () => {
    setHealthText("Checking...");
    try {
      const h = await checkWorkerHealth();
      setHealthText(h.ok ? `Online (protocol v${h.version ?? 1})` : "Degraded");
    } catch (err) {
      setHealthText(err instanceof Error ? `Offline: ${err.message}` : "Offline");
    }
  };

  const handleCheckUpdate = async () => {
    setUpdateBusy(true);
    setUpdateError(null);
    try {
      const res = await checkForAppUpdate();
      setUpdateInfo(res);
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : "Could not check updates.");
    } finally {
      setUpdateBusy(false);
    }
  };

  // Full-screen Incoming / Active Call overlay
  if (callScreen !== "none" && activePeer) {
    return (
      <SafeAreaView style={styles.root}>
        <StatusBar style="light" />
        <View style={styles.callContainer}>
          <Text style={styles.callHeading}>
            {callScreen === "incoming" ? "INCOMING CALL" : "ACTIVE CALL"}
          </Text>
          <View style={styles.callBadgeWrap}>
            <TrustBadge
              result={activePeer}
              reporting={reportBusy}
              onReport={(action) => handleReport(activePeer, action)}
            />
          </View>
          {statusNote ? <Text style={styles.statusNote}>{statusNote}</Text> : null}
          <View style={styles.callButtons}>
            {callScreen === "incoming" ? (
              <TouchableOpacity
                style={[styles.roundBtn, { backgroundColor: Colors.gold }]}
                onPress={() => setCallScreen("active")}
              >
                <Text style={styles.goldBtnText}>Answer</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              style={[styles.roundBtn, { backgroundColor: Colors.spam }]}
              onPress={() => {
                setCallScreen("none");
                setActivePeer(null);
              }}
            >
              <Text style={styles.endText}>
                {callScreen === "incoming" ? "Decline" : "End"}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <Text style={styles.brand}>DEVPRO DIALER</Text>
        <Text style={styles.idPill}>{identity ?? "Unregistered"}</Text>
      </View>

      <ScrollView contentContainerStyle={styles.body}>
        {tab === "keypad" ? (
          <View style={styles.section}>
            <TextInput
              value={dialInput}
              onChangeText={setDialInput}
              placeholder="wire#number, @handle, or phone"
              placeholderTextColor={Colors.textSecondary}
              style={styles.input}
            />
            <View style={styles.lookupRow}>
              <TouchableOpacity style={styles.secondaryBtn} onPress={() => runLookup(dialInput)}>
                <Text style={styles.goldText}>Lookup Caller ID</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={() => startCall(dialInput, "incoming")}
              >
                <Text style={styles.metaText}>Preview Incoming</Text>
              </TouchableOpacity>
            </View>

            {lookupBusy ? <ActivityIndicator color={Colors.gold} /> : null}
            {lookupResult ? (
              <TrustBadge
                result={lookupResult}
                reporting={reportBusy}
                onReport={(action) => handleReport(lookupResult, action)}
              />
            ) : null}

            <View style={styles.pad}>
              {KEYS.map((row) => (
                <View key={row.join("")} style={styles.padRow}>
                  {row.map((digit) => (
                    <TouchableOpacity
                      key={digit}
                      style={styles.key}
                      onPress={() => setDialInput((prev) => prev + digit)}
                    >
                      <Text style={styles.keyText}>{digit}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ))}
            </View>

            <View style={styles.callRow}>
              <TouchableOpacity
                style={styles.callBtn}
                onPress={() => startCall(dialInput, "active")}
              >
                <Text style={styles.goldBtnText}>Call</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.delBtn}
                onPress={() => setDialInput((prev) => prev.slice(0, -1))}
              >
                <Text style={styles.metaText}>⌫</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {tab === "recents" ? (
          <View style={styles.section}>
            <Text style={styles.title}>Recents</Text>
            {recents.length === 0 ? (
              <Text style={styles.metaText}>No calls yet.</Text>
            ) : (
              recents.map((item) => (
                <View key={item.id} style={styles.recentCard}>
                  <TrustBadge
                    result={
                      item.callerId ?? {
                        number: item.number,
                        ownerName: null,
                        status: "UNKNOWN",
                        spamReports: 0,
                        updatedAt: item.ts,
                      }
                    }
                    reporting={reportBusy}
                    onReport={(action) =>
                      handleReport(
                        item.callerId ?? {
                          number: item.number,
                          ownerName: null,
                          status: "UNKNOWN",
                          spamReports: 0,
                          updatedAt: item.ts,
                        },
                        action
                      )
                    }
                  />
                </View>
              ))
            )}
          </View>
        ) : null}

        {tab === "contacts" ? (
          <View style={styles.section}>
            <Text style={styles.title}>Invite-Only Registration</Text>
            <Text style={styles.metaText}>
              Claim a verified wire# identity with your one-time invite code.
            </Text>
            <TextInput
              value={inviteCode}
              onChangeText={setInviteCode}
              placeholder="Invite Code (INV-...)"
              placeholderTextColor={Colors.textSecondary}
              style={styles.input}
            />
            <TextInput
              value={secretPin}
              onChangeText={setSecretPin}
              secureTextEntry
              placeholder="Secret PIN (min 6 chars)"
              placeholderTextColor={Colors.textSecondary}
              style={styles.input}
            />
            <TextInput
              value={pubKeyInput}
              onChangeText={setPubKeyInput}
              placeholder="Ed25519 public key (base64url)"
              placeholderTextColor={Colors.textSecondary}
              style={styles.input}
            />
            <TouchableOpacity
              disabled={registerBusy}
              style={styles.callBtn}
              onPress={handleRegister}
            >
              <Text style={styles.goldBtnText}>
                {registerBusy ? "Registering..." : "Claim wire# Identity"}
              </Text>
            </TouchableOpacity>
            {statusNote ? <Text style={styles.statusNote}>{statusNote}</Text> : null}
          </View>
        ) : null}

        {tab === "settings" ? (
          <View style={styles.section}>
            <Text style={styles.title}>Settings</Text>
            <View style={styles.infoBox}>
              <Text style={styles.metaText}>App Version: {APP_VERSION}</Text>
              <Text style={styles.metaText}>Server Status: {healthText}</Text>
              <Text style={styles.metaText}>Identity: {identity ?? "Not registered"}</Text>
            </View>
            <TouchableOpacity style={styles.secondaryBtn} onPress={handleHealthCheck}>
              <Text style={styles.goldText}>Check Server Health</Text>
            </TouchableOpacity>

            <View
              style={[
                styles.infoBox,
                {
                  borderColor: updateInfo?.updateAvailable ? Colors.gold : Colors.border,
                },
              ]}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={[styles.goldText, { letterSpacing: 1.4 }]}>APP UPDATES</Text>
                {updateInfo?.updateAvailable ? (
                  <Text style={{ fontSize: 10, fontWeight: "700", color: Colors.obsidian, backgroundColor: Colors.gold, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 }}>
                    UPDATE AVAILABLE
                  </Text>
                ) : null}
              </View>
              <Text style={styles.metaText}>
                Current: v{APP_VERSION}
                {updateInfo ? ` · Latest: v${updateInfo.latestVersion}` : ""}
              </Text>
              {updateInfo?.sha256 ? (
                <Text style={[styles.metaText, { fontSize: 10 }]} numberOfLines={1}>
                  SHA-256: {updateInfo.sha256}
                </Text>
              ) : null}
              {updateError ? <Text style={{ color: Colors.spam, fontSize: 11 }}>{updateError}</Text> : null}
              <TouchableOpacity
                disabled={updateBusy}
                style={[styles.secondaryBtn, { marginTop: 6 }]}
                onPress={handleCheckUpdate}
              >
                <Text style={styles.goldText}>
                  {updateBusy ? "Checking..." : "Check for Updates"}
                </Text>
              </TouchableOpacity>
              {updateInfo?.updateAvailable ? (
                <TouchableOpacity
                  style={[styles.callBtn, { marginTop: 6 }]}
                  onPress={() => Linking.openURL(updateInfo.downloadUrl)}
                >
                  <Text style={styles.goldBtnText}>
                    Download {Platform.OS === "ios" ? "IPA" : "APK"} (v{updateInfo.latestVersion})
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>

            <View
              style={[
                styles.infoBox,
                {
                  borderColor:
                    remoteSnap.state === "ACTIVE" || remoteSnap.state === "CONNECTING"
                      ? Colors.gold
                      : remoteSnap.state === "ERROR"
                        ? Colors.spam
                        : Colors.border,
                },
              ]}
            >
              <Text style={[styles.goldText, { letterSpacing: 1.4 }]}>
                REMOTE SESSION · {remoteSnap.state}
              </Text>
              <Text style={styles.metaText}>
                {remoteSnap.state === "ACTIVE"
                  ? `Active room: ${remoteSnap.roomName ?? "connected"} (screen + touch + clipboard)`
                  : remoteSnap.lastError ?? remoteSnap.lastCommand ?? "Screen sharing is off."}
              </Text>
              {remoteSnap.state === "ACTIVE" || remoteSnap.state === "CONNECTING" ? (
                <TouchableOpacity
                  style={[styles.roundBtn, { backgroundColor: Colors.spam, marginTop: 8, alignItems: "center" }]}
                  onPress={() => remoteSession.stop("Stopped by user")}
                >
                  <Text style={styles.endText}>Stop Sharing</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={[styles.secondaryBtn, { marginTop: 8, borderColor: Colors.gold }]}
                  onPress={promptStartRemoteShare}
                >
                  <Text style={styles.goldText}>Start Remote Share (Consent)</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        ) : null}
      </ScrollView>

      <View style={styles.tabBar}>
        {(["keypad", "recents", "contacts", "settings"] as Tab[]).map((t) => (
          <TouchableOpacity key={t} style={styles.tabBtn} onPress={() => setTab(t)}>
            <Text style={[styles.tabLabel, tab === t ? styles.tabActive : null]}>
              {t.toUpperCase()}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.obsidian },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surface,
  },
  brand: { color: Colors.gold, fontSize: 13, fontWeight: "700", letterSpacing: 2 },
  idPill: { color: Colors.textSecondary, fontSize: 11 },
  body: { padding: 18, gap: 12 },
  section: { gap: 12 },
  title: { color: Colors.gold, fontSize: 20, fontWeight: "600" },
  input: {
    backgroundColor: Colors.surface,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 10,
    color: Colors.textPrimary,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
  },
  lookupRow: { flexDirection: "row", gap: 8 },
  secondaryBtn: {
    flex: 1,
    backgroundColor: Colors.surface,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: "center",
  },
  goldText: { color: Colors.gold, fontSize: 12, fontWeight: "600" },
  metaText: { color: Colors.textSecondary, fontSize: 12 },
  statusNote: { color: Colors.gold, fontSize: 12, textAlign: "center" },
  pad: { gap: 12, alignItems: "center", marginTop: 8 },
  padRow: { flexDirection: "row", gap: 20 },
  key: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: Colors.elevated,
    borderColor: Colors.border,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  keyText: { color: Colors.textPrimary, fontSize: 26 },
  callRow: { flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 20, marginTop: 8 },
  callBtn: {
    backgroundColor: Colors.gold,
    paddingHorizontal: 36,
    paddingVertical: 14,
    borderRadius: 999,
    alignItems: "center",
  },
  delBtn: { padding: 12 },
  goldBtnText: { color: Colors.obsidian, fontSize: 14, fontWeight: "700" },
  recentCard: { marginBottom: 4 },
  infoBox: {
    backgroundColor: Colors.surface,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 6,
  },
  tabBar: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surface,
  },
  tabBtn: { flex: 1, paddingVertical: 14, alignItems: "center" },
  tabLabel: { fontSize: 10, letterSpacing: 1, color: Colors.textSecondary },
  tabActive: { color: Colors.gold, fontWeight: "700" },
  callContainer: { flex: 1, justifyContent: "space-between", alignItems: "center", padding: 28 },
  callHeading: { color: Colors.gold, fontSize: 13, letterSpacing: 2, fontWeight: "700", marginTop: 24 },
  callBadgeWrap: { width: "100%" },
  callButtons: { flexDirection: "row", gap: 18, marginBottom: 24 },
  roundBtn: { paddingHorizontal: 28, paddingVertical: 14, borderRadius: 999 },
  endText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
});
