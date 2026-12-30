import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  Vibration,
  View,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { PermissionsChecklist } from "./src/components/PermissionsChecklist";
import { TrustBadge } from "./src/components/TrustBadge";
import {
  fetchMessages,
  sendRelayMessage,
  type RelayMessage,
} from "./src/services/messages";
import {
  formatRemainingConsent,
  getOrCreateDeviceId,
  remoteSession,
  type RemoteSessionSnapshot,
} from "./src/services/remoteSession";
import {
  checkForAppUpdate,
  downloadAndInstallUpdate,
  openManualDownload,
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

type Tab = "keypad" | "recents" | "messages" | "settings";
type CallScreen = "none" | "incoming" | "active";

const KEYPAD_ROWS: Array<Array<{ digit: string; sub: string }>> = [
  [
    { digit: "1", sub: "" },
    { digit: "2", sub: "ABC" },
    { digit: "3", sub: "DEF" },
  ],
  [
    { digit: "4", sub: "GHI" },
    { digit: "5", sub: "JKL" },
    { digit: "6", sub: "MNO" },
  ],
  [
    { digit: "7", sub: "PQRS" },
    { digit: "8", sub: "TUV" },
    { digit: "9", sub: "WXYZ" },
  ],
  [
    { digit: "*", sub: "" },
    { digit: "0", sub: "+" },
    { digit: "#", sub: "" },
  ],
];

export default function App() {
  const [identity, setIdentity] = useState<string | null>(null);
  const [deviceId, setDeviceId] = useState<string>("");
  const [tab, setTab] = useState<Tab>("keypad");
  const [dialInput, setDialInput] = useState("");
  const [lookupResult, setLookupResult] = useState<CallerIdResult | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [reportBusy, setReportBusy] = useState(false);
  const [callScreen, setCallScreen] = useState<CallScreen>("none");
  const [activePeer, setActivePeer] = useState<CallerIdResult | null>(null);
  const [recents, setRecents] = useState<RecentEntry[]>([]);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  // Real Messaging state (zero mock/demo conversations)
  const [messages, setMessages] = useState<RelayMessage[]>([]);
  const [msgPeer, setMsgPeer] = useState("admin");
  const [msgDraft, setMsgDraft] = useState("");
  const [msgBusy, setMsgBusy] = useState(false);
  const [msgError, setMsgError] = useState<string | null>(null);
  const seenMsgIds = useRef<Set<string>>(new Set());

  // Onboarding state (invite-only registration)
  const [inviteCode, setInviteCode] = useState("");
  const [secretPin, setSecretPin] = useState("");
  const [pubKeyInput, setPubKeyInput] = useState("");
  const [registerBusy, setRegisterBusy] = useState(false);

  // Settings health, updater & consent state
  const [healthText, setHealthText] = useState("Not checked");
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<number | null>(null);
  const [updateNote, setUpdateNote] = useState<string | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [pairCodeInput, setPairCodeInput] = useState("");
  const [pairBusy, setPairBusy] = useState(false);
  const [pairStatus, setPairStatus] = useState<string | null>(null);
  const [tick, setTick] = useState(Date.now());
  const [remoteSnap, setRemoteSnap] = useState<RemoteSessionSnapshot>({
    state: "IDLE",
    wsConnected: false,
    deviceId: null,
    roomName: null,
    pendingScreenRoom: null,
    tokenReady: false,
    incomingCall: null,
    consentDuration: null,
    consentExpiresAt: null,
    lastError: null,
    lastCommand: null,
  });

  useEffect(() => {
    let active = true;
    (async () => {
      const savedId = await getSavedIdentity();
      if (!active) return;
      setIdentity(savedId);
      const devId = await getOrCreateDeviceId(savedId);
      if (!active) return;
      setDeviceId(devId);
      const recs = await getRecents();
      if (active) setRecents(recs);
      await remoteSession.connect(savedId);
      // Silent background update check on launch (never interrupts UI on error).
      checkForAppUpdate()
        .then((res) => {
          if (active) setUpdateInfo(res);
        })
        .catch(() => {});
    })();

    const unSub = remoteSession.subscribe(setRemoteSnap);
    const unMsg = remoteSession.onRelayMessage((incoming) => {
      if (seenMsgIds.current.has(incoming.id)) return;
      seenMsgIds.current.add(incoming.id);
      setMessages((prev) => [...prev, incoming]);
    });

    return () => {
      active = false;
      unSub();
      unMsg();
      remoteSession.disconnect();
    };
  }, []);

  // Looping vibration & full-screen Accept/Decline UI for incoming CALL_RING.
  useEffect(() => {
    if (remoteSnap.incomingCall) {
      Vibration.vibrate([0, 800, 600], true);
      setActivePeer({
        number: remoteSnap.incomingCall.fromId,
        ownerName: remoteSnap.incomingCall.fromId,
        status: "VERIFIED",
        spamReports: 0,
        updatedAt: remoteSnap.incomingCall.ts,
      });
      setCallScreen("incoming");
    } else {
      Vibration.cancel();
    }
    return () => {
      Vibration.cancel();
    };
  }, [remoteSnap.incomingCall]);

  // Live countdown tick for timed consent memory.
  useEffect(() => {
    if (remoteSnap.state !== "ACTIVE" || !remoteSnap.consentExpiresAt) return;
    const id = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [remoteSnap.state, remoteSnap.consentExpiresAt]);

  // Load real messages when switching to Messages tab.
  useEffect(() => {
    if (tab !== "messages" || !deviceId) return;
    let cancelled = false;
    setMsgBusy(true);
    setMsgError(null);
    fetchMessages(deviceId)
      .then((list) => {
        if (cancelled) return;
        for (const m of list) seenMsgIds.current.add(m.id);
        setMessages(list);
      })
      .catch((err) => {
        if (!cancelled) {
          setMsgError(err instanceof Error ? err.message : "Could not load messages.");
        }
      })
      .finally(() => {
        if (!cancelled) setMsgBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, deviceId]);

  const promptConsentOptions = () => {
    Alert.alert(
      "Remote Share & Touch Control",
      "Choose how long the Admin Console is allowed to view and control this device:",
      [
        {
          text: "Allow for 5 minutes",
          onPress: () => remoteSession.setConsent("5m", identity),
        },
        {
          text: "Allow for 60 minutes",
          onPress: () => remoteSession.setConsent("60m", identity),
        },
        {
          text: "Allow until I change it",
          onPress: () => remoteSession.setConsent("until_changed", identity),
        },
        {
          text: "Deny",
          style: "destructive",
          onPress: () => remoteSession.setConsent("deny", identity),
        },
        { text: "Cancel", style: "cancel" },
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

  const handleSendMessage = async () => {
    const body = msgDraft.trim();
    if (!body || !deviceId) return;
    setMsgBusy(true);
    setMsgError(null);
    try {
      const sent = await sendRelayMessage(deviceId, msgPeer.trim() || "admin", body);
      seenMsgIds.current.add(sent.id);
      setMessages((prev) => [...prev, sent]);
      setMsgDraft("");
    } catch (err) {
      setMsgError(err instanceof Error ? err.message : "Send failed.");
    } finally {
      setMsgBusy(false);
    }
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
      setDeviceId(assigned);
      setSecretPin("");
      remoteSession.disconnect();
      await remoteSession.connect(assigned);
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
    setUpdateNote(null);
    try {
      const res = await checkForAppUpdate();
      setUpdateInfo(res);
      if (!res.updateAvailable) {
        setUpdateNote(`Up to date on v${APP_VERSION}.`);
      }
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : "Could not check updates.");
    } finally {
      setUpdateBusy(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!updateInfo) return;
    setUpdateInstalling(true);
    setUpdateError(null);
    setUpdateNote(null);
    setUpdateProgress(0);
    try {
      const msg = await downloadAndInstallUpdate(updateInfo, setUpdateProgress);
      setUpdateNote(msg);
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : "Install failed.");
    } finally {
      setUpdateInstalling(false);
    }
  };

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
                style={[styles.roundBtn, { backgroundColor: Colors.green }]}
                onPress={() => {
                  Vibration.cancel();
                  if (remoteSnap.incomingCall) {
                    remoteSession.respondToCall(remoteSnap.incomingCall, true);
                  }
                  setCallScreen("active");
                }}
              >
                <Text style={styles.callBtnText}>Answer</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              style={[styles.roundBtn, { backgroundColor: Colors.red }]}
              onPress={() => {
                Vibration.cancel();
                if (remoteSnap.incomingCall) {
                  remoteSession.respondToCall(remoteSnap.incomingCall, false);
                }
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
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View
            style={[
              styles.dot,
              { backgroundColor: remoteSnap.wsConnected ? Colors.green : Colors.textSecondary },
            ]}
          />
          <Text style={styles.idPill}>{identity ?? deviceId ?? "Connecting..."}</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.body}>
        {remoteSnap.pendingScreenRoom ? (
          <View style={styles.screenPromptBanner}>
            <Text style={styles.screenPromptTitle}>
              Screen Share Requested ({remoteSnap.pendingScreenRoom})
            </Text>
            <Text style={styles.metaText}>
              {Platform.OS === "ios"
                ? "iOS blocks background screen capture. Tap Allow to acknowledge or use ReplayKit Broadcast."
                : "Tap Allow to issue a room-locked LiveKit token and start sharing transparently."}
            </Text>
            <View style={{ flexDirection: "row", gap: 8, marginTop: 6 }}>
              <TouchableOpacity
                style={[styles.promptBtn, { backgroundColor: Colors.green }]}
                onPress={promptConsentOptions}
              >
                <Text style={styles.callBtnText}>Allow / Start Share</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.promptBtn, { backgroundColor: Colors.elevated, borderWidth: 1, borderColor: Colors.border }]}
                onPress={() => remoteSession.dismissScreenPrompt()}
              >
                <Text style={styles.metaText}>Decline</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {tab === "keypad" ? (
          <View style={styles.keypadWrap}>
            <View style={styles.dialDisplay}>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                style={dialInput ? styles.dialDigits : styles.dialPlaceholder}
              >
                {dialInput || "Enter number or wire#"}
              </Text>
            </View>
            <TextInput
              value={dialInput}
              onChangeText={setDialInput}
              placeholder="Type wire#number, @handle, or digits"
              placeholderTextColor={Colors.textSecondary}
              style={styles.inputCompact}
            />
            <TouchableOpacity style={styles.lookupChip} onPress={() => runLookup(dialInput)}>
              <Text style={styles.accentText}>Lookup Caller ID</Text>
            </TouchableOpacity>

            {lookupBusy ? <ActivityIndicator color={Colors.blue} /> : null}
            {lookupResult ? (
              <TrustBadge
                result={lookupResult}
                reporting={reportBusy}
                onReport={(action) => handleReport(lookupResult, action)}
              />
            ) : null}

            <View style={styles.pad}>
              {KEYPAD_ROWS.map((row, rIdx) => (
                <View key={rIdx} style={styles.padRow}>
                  {row.map((item) => (
                    <TouchableOpacity
                      key={item.digit}
                      activeOpacity={0.65}
                      style={styles.key}
                      onPress={() => setDialInput((prev) => prev + item.digit)}
                    >
                      <Text style={styles.keyText}>{item.digit}</Text>
                      {item.sub ? <Text style={styles.keySub}>{item.sub}</Text> : <View style={{ height: 11 }} />}
                    </TouchableOpacity>
                  ))}
                </View>
              ))}
            </View>

            <View style={styles.callRow}>
              <View style={styles.sideSlot} />
              <TouchableOpacity
                activeOpacity={0.75}
                style={styles.nativeCallCircle}
                onPress={() => startCall(dialInput, "active")}
              >
                <Text style={styles.callCircleText}>Call</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.sideSlot}
                onPress={() => setDialInput((prev) => prev.slice(0, -1))}
              >
                <Text style={styles.delText}>{dialInput ? "⌫" : ""}</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {tab === "recents" ? (
          <View style={styles.section}>
            <Text style={styles.title}>Recents</Text>
            {recents.length === 0 ? (
              <View style={styles.infoBox}>
                <Text style={styles.metaText}>No calls recorded yet.</Text>
              </View>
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

        {tab === "messages" ? (
          <View style={styles.section}>
            <Text style={styles.title}>Messages</Text>
            <TextInput
              value={msgPeer}
              onChangeText={setMsgPeer}
              placeholder="Recipient (admin, wire#number)"
              placeholderTextColor={Colors.textSecondary}
              style={styles.input}
            />

            {msgError ? <Text style={{ color: Colors.red, fontSize: 12 }}>{msgError}</Text> : null}
            {msgBusy && messages.length === 0 ? <ActivityIndicator color={Colors.blue} /> : null}

            {messages.length === 0 && !msgBusy ? (
              <View style={styles.infoBox}>
                <Text style={styles.metaText}>No messages yet. Send a message below to start.</Text>
              </View>
            ) : (
              <View style={{ gap: 8 }}>
                {messages.map((m) => {
                  const isMine = m.fromId === deviceId;
                  return (
                    <View
                      key={m.id}
                      style={[
                        styles.msgBubble,
                        isMine ? styles.msgOut : styles.msgIn,
                      ]}
                    >
                      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                        <Text style={{ color: Colors.blue, fontSize: 10, fontWeight: "700" }}>
                          {isMine ? "You" : m.fromId}
                        </Text>
                        <Text style={{ color: Colors.textSecondary, fontSize: 10 }}>
                          {new Date(m.createdAt).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}{" "}
                          · {m.status}
                        </Text>
                      </View>
                      <Text style={{ color: Colors.textPrimary, fontSize: 14, marginTop: 4 }}>
                        {m.body}
                      </Text>
                    </View>
                  );
                })}
              </View>
            )}

            <View style={{ flexDirection: "row", gap: 8, marginTop: 6 }}>
              <TextInput
                value={msgDraft}
                onChangeText={setMsgDraft}
                placeholder="Type a message..."
                placeholderTextColor={Colors.textSecondary}
                style={[styles.input, { flex: 1 }]}
              />
              <TouchableOpacity
                disabled={msgBusy || !msgDraft.trim()}
                style={[styles.sendBtn, !msgDraft.trim() ? { opacity: 0.45 } : null]}
                onPress={handleSendMessage}
              >
                <Text style={styles.callBtnText}>Send</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {tab === "settings" ? (
          <View style={styles.section}>
            <Text style={styles.title}>Settings</Text>

            <View style={styles.infoBox}>
              <Text style={styles.metaText}>App Version: v{APP_VERSION}</Text>
              <Text style={styles.metaText}>Server Status: {healthText}</Text>
              <Text style={styles.metaText}>
                Relay Socket: {remoteSnap.wsConnected ? "Connected" : "Reconnecting"}
              </Text>
              <Text style={styles.metaText}>Node ID: {deviceId || "—"}</Text>
              <Text style={styles.metaText}>Identity: {identity ?? "Unregistered"}</Text>
            </View>
            <TouchableOpacity style={styles.secondaryBtn} onPress={handleHealthCheck}>
              <Text style={styles.accentText}>Check Server Health</Text>
            </TouchableOpacity>

            {/* Device Pairing Code */}
            <View style={styles.infoBox}>
              <Text style={[styles.accentText, { letterSpacing: 1.2 }]}>
                PAIR WITH ADMIN CONSOLE
              </Text>
              <Text style={styles.metaText}>
                Enter the 6-char pairing code from VOIP Admin Settings to enroll a persistent Wire ID.
              </Text>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <TextInput
                  value={pairCodeInput}
                  onChangeText={setPairCodeInput}
                  autoCapitalize="characters"
                  placeholder="PAIR CODE"
                  placeholderTextColor={Colors.textSecondary}
                  style={[styles.input, { flex: 1 }]}
                />
                <TouchableOpacity
                  disabled={pairBusy || pairCodeInput.trim().length < 4}
                  style={[styles.sendBtn, pairCodeInput.trim().length < 4 ? { opacity: 0.45 } : null]}
                  onPress={async () => {
                    setPairBusy(true);
                    setPairStatus(null);
                    try {
                      const assigned = await remoteSession.claimPairingCode(pairCodeInput);
                      setDeviceId(assigned);
                      setIdentity(assigned);
                      setPairCodeInput("");
                      setPairStatus(`Paired as ${assigned} (room: scr-${assigned})`);
                    } catch (err) {
                      setPairStatus(err instanceof Error ? err.message : "Pairing failed.");
                    } finally {
                      setPairBusy(false);
                    }
                  }}
                >
                  <Text style={styles.callBtnText}>{pairBusy ? "…" : "Pair"}</Text>
                </TouchableOpacity>
              </View>
              {pairStatus ? <Text style={styles.statusNote}>{pairStatus}</Text> : null}
            </View>

            {/* Permissions Setup Checklist */}
            <PermissionsChecklist />

            {/* Remote Session w/ Timed Consent Memory */}
            <View
              style={[
                styles.infoBox,
                {
                  borderColor:
                    remoteSnap.state === "ACTIVE"
                      ? Colors.green
                      : remoteSnap.state === "REVOKED" || remoteSnap.state === "DENIED"
                        ? Colors.red
                        : Colors.border,
                },
              ]}
            >
              <Text style={[styles.accentText, { letterSpacing: 1.2 }]}>
                REMOTE SESSION · {remoteSnap.state}
              </Text>
              {remoteSnap.state === "ACTIVE" ? (
                <Text style={{ color: Colors.green, fontSize: 12, fontWeight: "600" }}>
                  {formatRemainingConsent(remoteSnap.consentExpiresAt, tick)}
                </Text>
              ) : null}
              <Text style={styles.metaText}>
                {remoteSnap.lastError ??
                  remoteSnap.lastCommand ??
                  "Screen sharing & touch control are off."}
              </Text>
              <View style={{ flexDirection: "row", gap: 8, marginTop: 6 }}>
                <TouchableOpacity
                  style={[styles.secondaryBtn, { borderColor: Colors.blue }]}
                  onPress={promptConsentOptions}
                >
                  <Text style={styles.accentText}>
                    {remoteSnap.state === "ACTIVE" ? "Change Duration" : "Allow Remote Share"}
                  </Text>
                </TouchableOpacity>
                {remoteSnap.state === "ACTIVE" ? (
                  <TouchableOpacity
                    style={[styles.roundBtn, { backgroundColor: Colors.red, paddingVertical: 10 }]}
                    onPress={() => remoteSession.revoke("Revoked by user")}
                  >
                    <Text style={styles.endText}>Revoke / Stop</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>

            {/* App Updates w/ Progress & Native APK Install */}
            <View
              style={[
                styles.infoBox,
                { borderColor: updateInfo?.updateAvailable ? Colors.blue : Colors.border },
              ]}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={[styles.accentText, { letterSpacing: 1.2 }]}>APP UPDATES</Text>
                {updateInfo?.updateAvailable ? (
                  <Text style={styles.badgePill}>UPDATE AVAILABLE</Text>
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
              {updateProgress !== null ? (
                <View style={{ gap: 4, marginTop: 4 }}>
                  <Text style={styles.metaText}>Downloading: {updateProgress}%</Text>
                  <View style={styles.progressTrack}>
                    <View style={[styles.progressFill, { width: `${updateProgress}%` }]} />
                  </View>
                </View>
              ) : null}
              {updateNote ? <Text style={{ color: Colors.green, fontSize: 12 }}>{updateNote}</Text> : null}
              {updateError ? <Text style={{ color: Colors.red, fontSize: 12 }}>{updateError}</Text> : null}
              <TouchableOpacity
                disabled={updateBusy || updateInstalling}
                style={[styles.secondaryBtn, { marginTop: 6 }]}
                onPress={handleCheckUpdate}
              >
                <Text style={styles.accentText}>
                  {updateBusy ? "Checking..." : "Check for Updates"}
                </Text>
              </TouchableOpacity>
              {updateInfo?.updateAvailable ? (
                <View style={{ gap: 6, marginTop: 6 }}>
                  <TouchableOpacity
                    disabled={updateInstalling}
                    style={styles.callBtn}
                    onPress={handleInstallUpdate}
                  >
                    <Text style={styles.callBtnText}>
                      {updateInstalling
                        ? "Downloading..."
                        : `Download & Install ${Platform.OS === "ios" ? "IPA" : "APK"} (v${updateInfo.latestVersion})`}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.secondaryBtn}
                    onPress={() => openManualDownload(updateInfo)}
                  >
                    <Text style={styles.accentText}>Manual Download Fallback / Retry</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>

            {/* Invite-only registration */}
            {!identity ? (
              <View style={styles.infoBox}>
                <Text style={[styles.accentText, { letterSpacing: 1.2 }]}>
                  INVITE-ONLY REGISTRATION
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
                  <Text style={styles.callBtnText}>
                    {registerBusy ? "Registering..." : "Claim wire# Identity"}
                  </Text>
                </TouchableOpacity>
                {statusNote ? <Text style={styles.statusNote}>{statusNote}</Text> : null}
              </View>
            ) : null}
          </View>
        ) : null}
      </ScrollView>

      <View style={styles.tabBar}>
        {(["keypad", "recents", "messages", "settings"] as Tab[]).map((t) => (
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
  brand: { color: Colors.blue, fontSize: 13, fontWeight: "700", letterSpacing: 2 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  idPill: { color: Colors.textSecondary, fontSize: 11 },
  body: { padding: 18, gap: 12 },
  section: { gap: 12 },
  title: { color: Colors.blue, fontSize: 20, fontWeight: "600" },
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
  secondaryBtn: {
    flex: 1,
    backgroundColor: Colors.surface,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: "center",
  },
  accentText: { color: Colors.blue, fontSize: 12, fontWeight: "600" },
  metaText: { color: Colors.textSecondary, fontSize: 12 },
  statusNote: { color: Colors.blue, fontSize: 12, textAlign: "center" },
  pad: { gap: 14, alignItems: "center", marginTop: 10 },
  padRow: { flexDirection: "row", gap: 22 },
  key: {
    width: 74,
    height: 74,
    borderRadius: 37,
    backgroundColor: Colors.surface,
    borderColor: Colors.border,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  keyText: { color: Colors.textPrimary, fontSize: 30, fontWeight: "400" },
  keySub: { color: Colors.textSecondary, fontSize: 9, letterSpacing: 1.4, fontWeight: "600", marginTop: -2 },
  keypadWrap: { alignItems: "center", gap: 10, paddingTop: 6 },
  dialDisplay: { minHeight: 46, justifyContent: "center", alignItems: "center", paddingHorizontal: 12 },
  dialDigits: { color: Colors.textPrimary, fontSize: 32, fontWeight: "500", letterSpacing: 1 },
  dialPlaceholder: { color: Colors.textSecondary, fontSize: 16 },
  inputCompact: {
    width: "100%",
    backgroundColor: Colors.surface,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 10,
    color: Colors.textPrimary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    textAlign: "center",
  },
  lookupChip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: Colors.blueMuted,
    backgroundColor: "#0A2540",
  },
  callRow: { flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 22, marginTop: 12 },
  sideSlot: { width: 74, height: 74, alignItems: "center", justifyContent: "center" },
  nativeCallCircle: {
    width: 74,
    height: 74,
    borderRadius: 37,
    backgroundColor: Colors.green,
    alignItems: "center",
    justifyContent: "center",
  },
  callCircleText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
  delText: { color: Colors.textSecondary, fontSize: 24 },
  screenPromptBanner: {
    backgroundColor: "#0A2540",
    borderColor: Colors.blue,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  screenPromptTitle: { color: Colors.blue, fontSize: 13, fontWeight: "700" },
  promptBtn: { flex: 1, paddingVertical: 9, borderRadius: 10, alignItems: "center" },
  callBtn: {
    backgroundColor: Colors.green,
    paddingHorizontal: 28,
    paddingVertical: 13,
    borderRadius: 999,
    alignItems: "center",
  },
  sendBtn: {
    backgroundColor: Colors.blue,
    paddingHorizontal: 20,
    borderRadius: 10,
    justifyContent: "center",
    alignItems: "center",
  },
  delBtn: { padding: 12 },
  callBtnText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  recentCard: { marginBottom: 4 },
  infoBox: {
    backgroundColor: Colors.surface,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 6,
  },
  msgBubble: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
  },
  msgOut: {
    marginLeft: 32,
    backgroundColor: "#0A2540",
    borderColor: Colors.blueMuted,
  },
  msgIn: {
    marginRight: 32,
    backgroundColor: Colors.surface,
    borderColor: Colors.border,
  },
  badgePill: {
    fontSize: 10,
    fontWeight: "700",
    color: "#FFFFFF",
    backgroundColor: Colors.blue,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: "hidden",
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: Colors.elevated,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    backgroundColor: Colors.blue,
  },
  tabBar: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surface,
  },
  tabBtn: { flex: 1, paddingVertical: 14, alignItems: "center" },
  tabLabel: { fontSize: 10, letterSpacing: 1, color: Colors.textSecondary },
  tabActive: { color: Colors.blue, fontWeight: "700" },
  callContainer: { flex: 1, justifyContent: "space-between", alignItems: "center", padding: 28 },
  callHeading: { color: Colors.blue, fontSize: 13, letterSpacing: 2, fontWeight: "700", marginTop: 24 },
  callBadgeWrap: { width: "100%" },
  callButtons: { flexDirection: "row", gap: 18, marginBottom: 24 },
  roundBtn: { paddingHorizontal: 24, paddingVertical: 13, borderRadius: 999 },
  endText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
});
