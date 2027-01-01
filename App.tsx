import React, { useEffect, useMemo, useState } from "react";
import {
  Alert,
  AppState,
  Linking,
  Modal,
  PermissionsAndroid,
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
import { ActiveCallView } from "./src/components/ActiveCallView";
import { ContactInfoModal } from "./src/components/ContactInfoModal";
import { IncomingCallView } from "./src/components/IncomingCallView";
import { RoomsTab } from "./src/components/RoomsTab";
import { SettingsTab } from "./src/components/SettingsTab";
import { VoipSettingsModal } from "./src/components/VoipSettingsModal";
import { ActiveTabPill, SpringKeypadButton } from "./src/lib/motion";
import {
  checkWorkerHealth,
  getRecents,
  getSavedIdentity,
  lookupCallerId,
  pushRecent,
  reportCaller,
  type CallerIdResult,
  type RecentEntry,
} from "./src/services/callerId";
import { nativeAgent } from "./src/services/nativeAgent";
import {
  formatRelativeTime,
  loadPhoneState,
  matchT9,
  saveBlocked,
  saveContacts,
  saveDefaultSim,
  saveFavorites,
  saveLayoutMode,
  type ContactItem,
  type LayoutMode,
  type SimLine,
} from "./src/services/phoneStore";
import {
  getOrCreateDeviceId,
  remoteSession,
  type RemoteSessionSnapshot,
} from "./src/services/remoteSession";
import {
  DEFAULT_CLOUD_URL,
  loadSavedServerConfig,
  switchActiveServer,
  verifyServerInfo,
  type ServerInfo,
} from "./src/services/serverConfig";
import {
  checkForAppUpdate,
  downloadAndInstallUpdate,
  openManualDownload,
  type UpdateCheckResult,
} from "./src/services/updater";
import { Colors } from "./src/theme";

type MainTab = "keypad" | "calls" | "rooms" | "settings";
type CallMode = "sim" | "voip";

const SECRET_CODES = new Set(["*#*#8647#*#*", "*#8647#"]);
const TABS: Array<{ key: MainTab; label: string }> = [
  { key: "keypad", label: "Keypad" },
  { key: "calls", label: "Calls" },
  { key: "rooms", label: "Rooms" },
  { key: "settings", label: "Settings" },
];

const KEYPAD_ROWS: Array<Array<{ digit: string; sub: string; longVal?: string }>> = [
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
    { digit: "*", sub: "," },
    { digit: "0", sub: "+", longVal: "+" },
    { digit: "#", sub: ";" },
  ],
];

export default function App() {
  const [tab, setTab] = useState<MainTab>("keypad");
  const [tabBarWidth, setTabBarWidth] = useState(0);
  const [callMode, setCallMode] = useState<CallMode>("sim");
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("classic");
  const [defaultSim, setDefaultSim] = useState<SimLine>("P");
  const [isDefaultDialer, setIsDefaultDialer] = useState(true);

  const [serverUrl, setServerUrl] = useState(DEFAULT_CLOUD_URL);
  const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null);

  const [favorites, setFavorites] = useState<Array<{ id: string; name: string; number: string; action: "call" | "message" | "video" | "mail"; createdAt: number }>>([]);
  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [recents, setRecents] = useState<RecentEntry[]>([]);
  const [blocked, setBlocked] = useState<string[]>([]);

  const [identity, setIdentity] = useState<string | null>(null);
  const [deviceId, setDeviceId] = useState("");
  const [remoteSnap, setRemoteSnap] = useState<RemoteSessionSnapshot>({
    state: "IDLE",
    wsConnected: false,
    deviceId: null,
    roomName: null,
    pendingScreenRoom: null,
    tokenReady: false,
    incomingCall: null,
    adminTerminatedCall: null,
    broadcast: null,
    consentDuration: null,
    consentExpiresAt: null,
    lastError: null,
    lastCommand: null,
  });

  const [voipSettingsOpen, setVoipSettingsOpen] = useState(false);
  const [healthText, setHealthText] = useState("Not checked");
  const [pairCodeInput, setPairCodeInput] = useState("");
  const [pairBusy, setPairBusy] = useState(false);
  const [pairStatus, setPairStatus] = useState<string | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<number | null>(null);
  const [updateNote, setUpdateNote] = useState<string | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [tick, setTick] = useState(Date.now());

  const [dialInput, setDialInput] = useState("");
  const [callsFilter, setCallsFilter] = useState<"all" | "missed">("all");
  const [infoTarget, setInfoTarget] = useState<{ name: string; number: string; email?: string } | null>(null);
  const [addContactOpen, setAddContactOpen] = useState(false);
  const [addName, setAddName] = useState("");
  const [addNumber, setAddNumber] = useState("");

  const [incomingPeer, setIncomingPeer] = useState<CallerIdResult | null>(null);
  const [screeningNote, setScreeningNote] = useState<string | null>(null);
  const [activeCall, setActiveCall] = useState<{
    name: string;
    number: string;
    callId: string;
    livekitRoom: string;
    startedAt: number;
    minimized: boolean;
  } | null>(null);
  const [reportBusy, setReportBusy] = useState(false);

  const refreshDefaultDialer = async () => {
    if (Platform.OS !== "android") return;
    if (nativeAgent.available) {
      const held = await nativeAgent.isDefaultDialer();
      setIsDefaultDialer(held);
    } else {
      setIsDefaultDialer(true);
    }
  };

  useEffect(() => {
    let active = true;
    (async () => {
      const [cfg, savedId, recs, phone] = await Promise.all([
        loadSavedServerConfig(),
        getSavedIdentity(),
        getRecents(),
        loadPhoneState(),
      ]);
      if (!active) return;
      setServerUrl(cfg.url);
      setServerInfo(cfg.info);
      verifyServerInfo(cfg.url).then((inf) => active && setServerInfo(inf)).catch(() => {});
      setIdentity(savedId);
      setRecents(recs);
      setFavorites(phone.favorites);
      setContacts(phone.contacts);
      setBlocked(phone.blocked);
      setLayoutMode(phone.layoutMode);
      setDefaultSim(phone.defaultSim);
      const devId = await getOrCreateDeviceId(savedId);
      if (!active) return;
      setDeviceId(devId);
      if (nativeAgent.available) {
        const wsUrl = cfg.url.replace(/^https:\/\//i, "wss://").replace(/^http:\/\//i, "ws://") + "/ws";
        nativeAgent.startAgent(devId, wsUrl).catch(() => {});
        nativeAgent.sendCapabilitiesReport().catch(() => {});
      }
      refreshDefaultDialer().catch(() => {});
      await remoteSession.connect(savedId);
      checkForAppUpdate().then((res) => active && setUpdateInfo(res)).catch(() => {});
    })();

    const unSub = remoteSession.subscribe(setRemoteSnap);
    const unCall = nativeAgent.subscribeCallState((snap) => {
      if (!snap) {
        setActiveCall(null);
        setIncomingPeer(null);
        return;
      }
      if (snap.state === "RINGING" && snap.direction === "in") {
        setIncomingPeer({
          number: snap.number,
          ownerName: snap.displayName || snap.number,
          status: snap.kind === "sim" ? "UNKNOWN" : "VERIFIED",
          spamReports: 0,
          updatedAt: snap.startedAtMs,
        });
      } else if (
        snap.state === "DIALING" ||
        snap.state === "CONNECTING" ||
        snap.state === "ACTIVE" ||
        snap.state === "HOLDING"
      ) {
        setIncomingPeer(null);
        setActiveCall((prev) => ({
          name: snap.displayName || prev?.name || "",
          number: snap.number,
          callId: snap.callId,
          livekitRoom: snap.livekitRoom ?? `call-${snap.number}`,
          startedAt: snap.connectedAtMs ?? snap.startedAtMs,
          minimized: prev?.callId === snap.callId ? prev.minimized : false,
        }));
      }
    });
    const appSub = AppState.addEventListener("change", (s) => {
      if (s === "active") refreshDefaultDialer().catch(() => {});
    });

    return () => {
      active = false;
      unSub();
      unCall();
      appSub.remove();
      remoteSession.disconnect();
    };
  }, []);

  // Incoming CALL_RING -> enforce blocked callers; native CallAudioManager rings on Android.
  useEffect(() => {
    const incoming = remoteSnap.incomingCall;
    if (incoming) {
      if (blocked.includes(incoming.fromId)) {
        nativeAgent.rejectCall().catch(() => {});
        remoteSession.respondToCall(incoming, false);
        pushRecent({
          id: `${Date.now()}`,
          number: incoming.fromId,
          direction: "missed",
          ts: Date.now(),
        }).then(setRecents);
        return;
      }
      if (!nativeAgent.available) Vibration.vibrate([0, 800, 600], true);
      setScreeningNote(null);
      setIncomingPeer({
        number: incoming.fromId,
        ownerName: incoming.fromId,
        status: "VERIFIED",
        spamReports: 0,
        updatedAt: incoming.ts,
      });
    } else {
      Vibration.cancel();
    }
    return () => Vibration.cancel();
  }, [remoteSnap.incomingCall, blocked]);

  // Administrator CALL_TERMINATE toast + auto-dismiss
  useEffect(() => {
    if (!remoteSnap.adminTerminatedCall) return;
    setActiveCall(null);
    setIncomingPeer(null);
    const id = setTimeout(() => remoteSession.dismissAdminTerminatedToast(), 5000);
    return () => clearTimeout(id);
  }, [remoteSnap.adminTerminatedCall]);

  useEffect(() => {
    if (remoteSnap.state !== "ACTIVE" || !remoteSnap.consentExpiresAt) return;
    const id = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [remoteSnap.state, remoteSnap.consentExpiresAt]);

  const appendDigit = (val: string) => {
    setDialInput((prev) => {
      const next = prev + val;
      if (SECRET_CODES.has(next)) {
        setVoipSettingsOpen(true);
        return "";
      }
      return next;
    });
  };

  const t9Matches = useMemo(() => matchT9(dialInput, contacts), [dialInput, contacts]);

  const groupedCalls = useMemo(() => {
    const filtered = recents.filter((r) => (callsFilter === "missed" ? r.direction === "missed" : true));
    const out: Array<RecentEntry & { count: number }> = [];
    for (const r of filtered) {
      const last = out[out.length - 1];
      if (last && last.number === r.number && last.direction === r.direction) last.count += 1;
      else out.push({ ...r, count: 1 });
    }
    return out;
  }, [recents, callsFilter]);

  const startCall = async (num: string, displayName?: string, modeOverride?: CallMode) => {
    const trimmed = num.trim();
    if (!trimmed) return;
    if (SECRET_CODES.has(trimmed)) {
      setDialInput("");
      setVoipSettingsOpen(true);
      return;
    }
    const mode = modeOverride ?? callMode;
    const cid = await lookupCallerId(trimmed);
    const updated = await pushRecent({
      id: `${Date.now()}`,
      number: trimmed,
      direction: "out",
      ts: Date.now(),
      callerId: cid,
    });
    setRecents(updated);

    const callId = `call-${Date.now()}`;
    const livekitRoom = `call-${trimmed}`;

    if (mode === "sim" && !trimmed.startsWith("wire#") && !trimmed.startsWith("@")) {
      if (nativeAgent.available && Platform.OS === "android") {
        const perm = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CALL_PHONE);
        if (perm !== PermissionsAndroid.RESULTS.GRANTED) {
          Alert.alert("Permission Required", "Grant Phone Calls (CALL_PHONE) to place SIM calls.");
          return;
        }
        try {
          await nativeAgent.placeSimCall(trimmed);
          setActiveCall({
            name: displayName || cid.ownerName || "",
            number: trimmed,
            callId,
            livekitRoom,
            startedAt: Date.now(),
            minimized: false,
          });
          return;
        } catch (err) {
          Alert.alert("SIM Call Failed", err instanceof Error ? err.message : "TelecomManager.placeCall failed.");
          return;
        }
      }
      const telUrl = `tel:${trimmed.replace(/\s+/g, "")}`;
      if (await Linking.canOpenURL(telUrl).catch(() => false)) {
        Linking.openURL(telUrl).catch(() => {});
        return;
      }
    }

    if (nativeAgent.available && Platform.OS === "android") {
      nativeAgent
        .startOutgoingVoipRingback(callId, trimmed, displayName || cid.ownerName || trimmed, livekitRoom)
        .catch(() => {});
    }
    remoteSession.sendCallRing(trimmed, callId, livekitRoom);
    setActiveCall({
      name: displayName || cid.ownerName || "",
      number: trimmed,
      callId,
      livekitRoom,
      startedAt: Date.now(),
      minimized: false,
    });
  };

  const handleSwitchServer = async (nextUrl: string) => {
    const res = await switchActiveServer(nextUrl);
    setServerUrl(res.url);
    setServerInfo(res.info);
    if (nativeAgent.available && deviceId) {
      const wsUrl = res.url.replace(/^https:\/\//i, "wss://").replace(/^http:\/\//i, "ws://") + "/ws";
      nativeAgent.startAgent(deviceId, wsUrl).catch(() => {});
    }
    await remoteSession.reconnectToActiveServer();
  };

  const promptConsent = () => {
    Alert.alert("Remote Share & Touch Control", "Choose how long the Admin Console may connect:", [
      { text: "5 minutes", onPress: () => remoteSession.setConsent("5m", identity) },
      { text: "60 minutes", onPress: () => remoteSession.setConsent("60m", identity) },
      { text: "Until changed", onPress: () => remoteSession.setConsent("until_changed", identity) },
      { text: "Deny", style: "destructive", onPress: () => remoteSession.setConsent("deny", identity) },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  const handleReport = async (target: CallerIdResult, action: "spam" | "safe") => {
    setReportBusy(true);
    try {
      const updated = await reportCaller(target.number, action, identity ?? undefined);
      setIncomingPeer((prev) => (prev?.number === updated.number ? updated : prev));
    } finally {
      setReportBusy(false);
    }
  };

  // Full-screen Incoming Call Overlay
  if (incomingPeer) {
    return (
      <IncomingCallView
        peer={incomingPeer}
        lockedStyle={true}
        screeningNote={screeningNote}
        reportBusy={reportBusy}
        onReport={(a) => handleReport(incomingPeer, a)}
        onQuickReply={(txt) => {
          Alert.alert("Reply Sent", txt);
          Vibration.cancel();
          nativeAgent.stopRingAudio().catch(() => {});
          nativeAgent.rejectCall().catch(() => {});
          if (remoteSnap.incomingCall) remoteSession.respondToCall(remoteSnap.incomingCall, false);
          setIncomingPeer(null);
        }}
        onScreenCall={() => setScreeningNote("Live Voicemail active — waiting for caller speech.")}
        onAccept={() => {
          Vibration.cancel();
          nativeAgent.stopRingAudio().catch(() => {});
          nativeAgent.answerCall().catch(() => {});
          const inc = remoteSnap.incomingCall;
          if (inc) remoteSession.respondToCall(inc, true);
          setActiveCall({
            name: incomingPeer.ownerName || "",
            number: incomingPeer.number,
            callId: inc?.callId ?? `call-${Date.now()}`,
            livekitRoom: inc?.livekitRoom ?? `call-${incomingPeer.number}`,
            startedAt: Date.now(),
            minimized: false,
          });
          setIncomingPeer(null);
        }}
        onDecline={() => {
          Vibration.cancel();
          nativeAgent.stopRingAudio().catch(() => {});
          nativeAgent.rejectCall().catch(() => {});
          if (remoteSnap.incomingCall) {
            remoteSession.respondToCall(remoteSnap.incomingCall, false);
            pushRecent({ id: `${Date.now()}`, number: remoteSnap.incomingCall.fromId, direction: "missed", ts: Date.now() }).then(setRecents);
          }
          setIncomingPeer(null);
        }}
      />
    );
  }

  // Full-screen Active Call Overlay
  if (activeCall && !activeCall.minimized) {
    return (
      <ActiveCallView
        name={activeCall.name}
        number={activeCall.number}
        startedAt={activeCall.startedAt}
        simLine={defaultSim}
        onMinimize={() => setActiveCall((prev) => (prev ? { ...prev, minimized: true } : null))}
        onOpenInfo={() => setInfoTarget({ name: activeCall.name, number: activeCall.number })}
        onEndCall={() => {
          nativeAgent.hangupCall().catch(() => {});
          remoteSession.sendCallHangup(activeCall.number, activeCall.callId, "hangup");
          setActiveCall(null);
        }}
      />
    );
  }

  const activeTabIndex = TABS.findIndex((t) => t.key === tab);

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" translucent />

      {/* Emergency Org Broadcast Banner */}
      {remoteSnap.broadcast ? (
        <View style={[styles.broadcastBanner, remoteSnap.broadcast.priority === "emergency" ? styles.broadcastEmerg : null]}>
          <View style={{ flex: 1 }}>
            <Text style={styles.broadcastTitle}>
              {remoteSnap.broadcast.priority.toUpperCase()} · {remoteSnap.broadcast.title}
            </Text>
            <Text style={styles.broadcastMsg}>{remoteSnap.broadcast.message}</Text>
          </View>
          <TouchableOpacity onPress={() => remoteSession.dismissBroadcast()} style={styles.dismissBtn}>
            <Text style={styles.dismissText}>✕</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Admin Terminated Call Toast */}
      {remoteSnap.adminTerminatedCall ? (
        <View style={styles.termToast}>
          <Text style={styles.termToastText}>Call ended by administrator</Text>
        </View>
      ) : null}

      {/* Minimized Active Call Pill */}
      {activeCall?.minimized ? (
        <TouchableOpacity
          style={styles.activePill}
          onPress={() => setActiveCall((prev) => (prev ? { ...prev, minimized: false } : null))}
        >
          <Text style={styles.activePillText}>● {activeCall.name || activeCall.number} · Tap to return</Text>
        </TouchableOpacity>
      ) : null}

      {/* Main Content */}
      <View style={styles.content}>
        {tab === "keypad" ? (
          <View style={styles.keypadScreen}>
            {/* Top Mode Row: Server Pill + SIM/VoIP Toggle */}
            <View style={styles.topStrip}>
              <View style={styles.modeChip}>
                <View style={[styles.wsDot, { backgroundColor: remoteSnap.wsConnected ? Colors.green : Colors.amber }]} />
                <Text style={styles.modeChipText}>
                  {serverInfo?.mode === "self-hosted" ? "SELF-HOSTED" : "CLOUD"}
                </Text>
              </View>

              <View style={styles.segWrap}>
                {(["sim", "voip"] as CallMode[]).map((m) => (
                  <TouchableOpacity
                    key={m}
                    style={[styles.segBtn, callMode === m ? styles.segActive : null]}
                    onPress={() => setCallMode(m)}
                  >
                    <Text style={[styles.segText, callMode === m ? { color: "#0a0a0c" } : null]}>
                      {m.toUpperCase()}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <TouchableOpacity
                style={styles.simPill}
                onPress={async () => {
                  const next: SimLine = defaultSim === "P" ? "S" : "P";
                  setDefaultSim(next);
                  await saveDefaultSim(next);
                }}
              >
                <Text style={styles.simPillText}>{defaultSim}</Text>
              </TouchableOpacity>
            </View>

            {/* Default Dialer Prompt Banner (Android) */}
            {Platform.OS === "android" && !isDefaultDialer ? (
              <TouchableOpacity
                style={styles.defaultBanner}
                onPress={() => nativeAgent.requestDefaultDialer().then(refreshDefaultDialer)}
              >
                <Text style={styles.defaultBannerTitle}>Set DevPro as Default Phone App</Text>
                <Text style={styles.defaultBannerSub}>Tap to enable native SIM calling (ROLE_DIALER)</Text>
              </TouchableOpacity>
            ) : null}

            {/* T9 Match */}
            <View style={styles.t9Area}>
              {t9Matches.length > 0 ? (
                <TouchableOpacity
                  style={styles.t9Card}
                  onPress={() => startCall(t9Matches[0]!.number, t9Matches[0]!.name)}
                >
                  <Text style={styles.t9Text}>
                    {t9Matches[0]!.name} · {t9Matches[0]!.number}
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>

            {/* Dial Number Display */}
            <View style={styles.displayWrap}>
              <Text numberOfLines={1} adjustsFontSizeToFit style={styles.dialNumber}>
                {dialInput}
              </Text>
              {dialInput ? (
                <TouchableOpacity
                  onPress={() => {
                    setAddName("");
                    setAddNumber(dialInput);
                    setAddContactOpen(true);
                  }}
                >
                  <Text style={styles.addNumLink}>Add Contact</Text>
                </TouchableOpacity>
              ) : (
                <Text style={styles.readyHint}>
                  {callMode === "sim" ? "Physical SIM Telecom ready" : "Encrypted VoIP ready"}
                </Text>
              )}
            </View>

            {/* Tactile Spring 3x4 Keypad */}
            <View style={styles.grid}>
              {KEYPAD_ROWS.map((row, ri) => (
                <View key={ri} style={styles.gridRow}>
                  {row.map((k) => (
                    <SpringKeypadButton
                      key={k.digit}
                      digit={k.digit}
                      sub={k.sub}
                      onPress={() => appendDigit(k.digit)}
                      onLongPress={k.longVal ? () => appendDigit(k.longVal!) : undefined}
                    />
                  ))}
                </View>
              ))}
            </View>

            {/* Call / Backspace Row */}
            <View style={styles.callRow}>
              <View style={styles.sideSlot} />
              <TouchableOpacity
                activeOpacity={0.85}
                style={[styles.callCircle, callMode === "voip" ? styles.callCircleGold : null]}
                onPress={() => startCall(dialInput)}
              >
                <Text style={[styles.callText, callMode === "voip" ? { color: "#0a0a0c" } : null]}>
                  {callMode === "sim" ? "Call" : "VoIP"}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.sideSlot}
                onPress={() => setDialInput((p) => p.slice(0, -1))}
                onLongPress={() => setDialInput("")}
              >
                <Text style={styles.backIcon}>{dialInput ? "⌫" : ""}</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {tab === "calls" ? (
          <ScrollView contentContainerStyle={styles.scrollBody}>
            <View style={styles.pageHeader}>
              <Text style={styles.largeTitle}>Calls</Text>
              <View style={styles.segWrap}>
                {(["all", "missed"] as const).map((f) => (
                  <TouchableOpacity
                    key={f}
                    style={[styles.segBtn, callsFilter === f ? styles.segActive : null]}
                    onPress={() => setCallsFilter(f)}
                  >
                    <Text style={[styles.segText, callsFilter === f ? { color: "#0a0a0c" } : null]}>
                      {f.toUpperCase()}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            {groupedCalls.length === 0 ? (
              <View style={styles.glassCard}>
                <Text style={styles.emptyText}>No recent calls.</Text>
              </View>
            ) : (
              groupedCalls.map((item) => (
                <TouchableOpacity
                  key={item.id}
                  style={styles.callRowCard}
                  onPress={() => startCall(item.number, item.callerId?.ownerName || undefined)}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rowTitle, item.direction === "missed" ? { color: Colors.red } : null]}>
                      {item.callerId?.ownerName || item.number}
                      {item.count > 1 ? ` (${item.count})` : ""}
                    </Text>
                    <Text style={styles.rowSub}>
                      {item.direction.toUpperCase()} · {formatRelativeTime(item.ts)}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => setInfoTarget({ name: item.callerId?.ownerName || "", number: item.number })}
                  >
                    <Text style={styles.infoIcon}>ⓘ</Text>
                  </TouchableOpacity>
                </TouchableOpacity>
              ))
            )}
          </ScrollView>
        ) : null}

        {tab === "rooms" ? <RoomsTab deviceId={deviceId} /> : null}

        {tab === "settings" ? (
          <SettingsTab
            deviceId={deviceId}
            identity={identity}
            serverUrl={serverUrl}
            serverInfo={serverInfo}
            wsConnected={remoteSnap.wsConnected}
            isDefaultDialer={isDefaultDialer}
            updateInfo={updateInfo}
            updateBusy={updateBusy}
            updateInstalling={updateInstalling}
            updateProgress={updateProgress}
            updateNote={updateNote}
            updateError={updateError}
            onSwitchServer={handleSwitchServer}
            onRequestDefaultDialer={() => nativeAgent.requestDefaultDialer().then(refreshDefaultDialer)}
            onCheckUpdate={async () => {
              setUpdateBusy(true);
              setUpdateError(null);
              try {
                const res = await checkForAppUpdate();
                setUpdateInfo(res);
                setUpdateNote(res.updateAvailable ? null : "Up to date.");
              } catch (err) {
                setUpdateError(err instanceof Error ? err.message : "Update check failed.");
              } finally {
                setUpdateBusy(false);
              }
            }}
            onInstallUpdate={async () => {
              if (!updateInfo) return;
              setUpdateInstalling(true);
              setUpdateError(null);
              setUpdateProgress(0);
              try {
                setUpdateNote(await downloadAndInstallUpdate(updateInfo, setUpdateProgress));
              } catch (err) {
                setUpdateError(err instanceof Error ? err.message : "Install failed.");
              } finally {
                setUpdateInstalling(false);
              }
            }}
            onManualDownload={() => {
              if (updateInfo) openManualDownload(updateInfo);
            }}
            onOpenAdvanced={() => setVoipSettingsOpen(true)}
          />
        ) : null}
      </View>

      {/* Frosted Liquid-Glass 4-Tab Bar with Spring Sliding Pill */}
      <View
        style={styles.tabBar}
        onLayout={(e) => setTabBarWidth(e.nativeEvent.layout.width)}
      >
        <ActiveTabPill activeIndex={activeTabIndex} tabCount={TABS.length} barWidth={tabBarWidth} />
        {TABS.map((t) => (
          <TouchableOpacity key={t.key} style={styles.tabBtn} onPress={() => setTab(t.key)}>
            <Text style={[styles.tabLabel, tab === t.key ? styles.tabActive : null]}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Contact Info Modal */}
      {infoTarget ? (
        <ContactInfoModal
          visible={true}
          name={infoTarget.name}
          number={infoTarget.number}
          email={infoTarget.email}
          history={recents
            .filter((r) => r.number === infoTarget.number)
            .map((r) => ({ id: r.id, ts: r.ts, direction: r.direction }))}
          isFavorite={favorites.some((f) => f.number === infoTarget.number)}
          isBlocked={blocked.includes(infoTarget.number)}
          onClose={() => setInfoTarget(null)}
          onAction={(a) => {
            const num = infoTarget.number;
            const nm = infoTarget.name;
            setInfoTarget(null);
            if (a === "call") startCall(num, nm);
          }}
          onToggleFavorite={async () => {
            const exists = favorites.some((f) => f.number === infoTarget.number);
            const next = exists
              ? favorites.filter((f) => f.number !== infoTarget.number)
              : [{ id: `${Date.now()}`, name: infoTarget.name || infoTarget.number, number: infoTarget.number, action: "call" as const, createdAt: Date.now() }, ...favorites];
            setFavorites(next);
            await saveFavorites(next);
          }}
          onToggleBlock={async () => {
            const next = blocked.includes(infoTarget.number)
              ? blocked.filter((b) => b !== infoTarget.number)
              : [...blocked, infoTarget.number];
            setBlocked(next);
            await saveBlocked(next);
          }}
        />
      ) : null}

      {/* Quick Add Contact Modal */}
      <Modal visible={addContactOpen} animationType="fade" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.rowTitle}>Save Contact</Text>
            <TextInput
              value={addName}
              onChangeText={setAddName}
              placeholder="Name"
              placeholderTextColor={Colors.textSecondary}
              style={styles.modalInput}
            />
            <TextInput
              value={addNumber}
              onChangeText={setAddNumber}
              placeholder="Phone or wire#"
              placeholderTextColor={Colors.textSecondary}
              style={styles.modalInput}
            />
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 16 }}>
              <TouchableOpacity onPress={() => setAddContactOpen(false)}>
                <Text style={styles.rowSub}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={async () => {
                  if (!addNumber.trim()) return;
                  const next = [{ id: `${Date.now()}`, name: addName.trim() || addNumber.trim(), number: addNumber.trim(), createdAt: Date.now() }, ...contacts];
                  setContacts(next);
                  await saveContacts(next);
                  setAddContactOpen(false);
                }}
              >
                <Text style={{ color: Colors.gold, fontWeight: "700" }}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Advanced Pairing / Consent / Updater Modal */}
      <VoipSettingsModal
        visible={voipSettingsOpen}
        onClose={() => setVoipSettingsOpen(false)}
        layoutMode={layoutMode}
        onChangeLayout={async (m) => {
          setLayoutMode(m);
          await saveLayoutMode(m);
        }}
        deviceId={deviceId}
        identity={identity}
        healthText={healthText}
        onCheckHealth={async () => {
          setHealthText("Checking...");
          try {
            const h = await checkWorkerHealth();
            setHealthText(h.ok ? `Online (v${h.version ?? 1})` : "Degraded");
          } catch {
            setHealthText("Offline");
          }
        }}
        remoteSnap={remoteSnap}
        tick={tick}
        onPromptConsent={promptConsent}
        onRevokeConsent={() => remoteSession.revoke("Revoked by user")}
        pairCodeInput={pairCodeInput}
        onChangePairCode={setPairCodeInput}
        pairBusy={pairBusy}
        pairStatus={pairStatus}
        onClaimPair={async () => {
          setPairBusy(true);
          setPairStatus(null);
          try {
            const assigned = await remoteSession.claimPairingCode(pairCodeInput);
            setDeviceId(assigned);
            setIdentity(assigned);
            setPairCodeInput("");
            setPairStatus(`Paired as ${assigned}`);
          } catch (err) {
            setPairStatus(err instanceof Error ? err.message : "Pairing failed.");
          } finally {
            setPairBusy(false);
          }
        }}
        updateInfo={updateInfo}
        updateBusy={updateBusy}
        updateInstalling={updateInstalling}
        updateProgress={updateProgress}
        updateNote={updateNote}
        updateError={updateError}
        onCheckUpdate={async () => {
          setUpdateBusy(true);
          setUpdateError(null);
          try {
            setUpdateInfo(await checkForAppUpdate());
          } catch (err) {
            setUpdateError(err instanceof Error ? err.message : "Check failed.");
          } finally {
            setUpdateBusy(false);
          }
        }}
        onInstallUpdate={async () => {
          if (!updateInfo) return;
          setUpdateInstalling(true);
          setUpdateError(null);
          setUpdateProgress(0);
          try {
            setUpdateNote(await downloadAndInstallUpdate(updateInfo, setUpdateProgress));
          } catch (err) {
            setUpdateError(err instanceof Error ? err.message : "Install failed.");
          } finally {
            setUpdateInstalling(false);
          }
        }}
        onManualDownload={() => {
          if (updateInfo) openManualDownload(updateInfo);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.obsidian },
  content: { flex: 1 },
  scrollBody: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 28, gap: 10 },
  pageHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 },
  largeTitle: { color: Colors.textPrimary, fontSize: 32, fontWeight: "700" },
  glassCard: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 16,
    padding: 20,
  },
  emptyText: { color: Colors.textSecondary, fontSize: 13, textAlign: "center" },
  callRowCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 14,
    padding: 14,
  },
  rowTitle: { color: Colors.textPrimary, fontSize: 16, fontWeight: "600" },
  rowSub: { color: Colors.textSecondary, fontSize: 11, marginTop: 2 },
  infoIcon: { color: Colors.gold, fontSize: 20, paddingLeft: 8 },
  keypadScreen: { flex: 1, justifyContent: "flex-end", paddingHorizontal: 22, paddingBottom: 18 },
  topStrip: {
    position: "absolute",
    top: 10,
    left: 18,
    right: 18,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  modeChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  wsDot: { width: 6, height: 6, borderRadius: 3 },
  modeChipText: { color: Colors.gold, fontSize: 9, fontWeight: "700", letterSpacing: 1 },
  segWrap: {
    flexDirection: "row",
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 999,
    padding: 2,
  },
  segBtn: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999 },
  segActive: { backgroundColor: Colors.gold },
  segText: { color: Colors.textSecondary, fontSize: 10, fontWeight: "700", letterSpacing: 0.6 },
  simPill: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: Colors.goldSoft,
    borderWidth: 1,
    borderColor: Colors.goldBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  simPillText: { color: Colors.gold, fontSize: 12, fontWeight: "700" },
  defaultBanner: {
    position: "absolute",
    top: 52,
    left: 18,
    right: 18,
    backgroundColor: Colors.goldSoft,
    borderWidth: 1,
    borderColor: Colors.goldBorder,
    borderRadius: 14,
    paddingVertical: 9,
    paddingHorizontal: 14,
  },
  defaultBannerTitle: { color: Colors.gold, fontSize: 12, fontWeight: "700" },
  defaultBannerSub: { color: Colors.textPrimary, fontSize: 10, opacity: 0.82, marginTop: 1 },
  t9Area: { minHeight: 32, justifyContent: "center", alignItems: "center" },
  t9Card: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.goldBorder,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 5,
  },
  t9Text: { color: Colors.gold, fontSize: 12, fontWeight: "600" },
  displayWrap: { minHeight: 74, justifyContent: "center", alignItems: "center", gap: 4, marginBottom: 8 },
  dialNumber: { color: Colors.textPrimary, fontSize: 38, fontWeight: "300", letterSpacing: 1.5 },
  addNumLink: { color: Colors.gold, fontSize: 13, fontWeight: "600" },
  readyHint: { color: Colors.textSecondary, fontSize: 11 },
  grid: { gap: 14, alignItems: "center" },
  gridRow: { flexDirection: "row", gap: 22 },
  callRow: { flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 22, marginTop: 16 },
  sideSlot: { width: 78, height: 78, alignItems: "center", justifyContent: "center" },
  callCircle: {
    width: 78,
    height: 78,
    borderRadius: 39,
    backgroundColor: Colors.green,
    alignItems: "center",
    justifyContent: "center",
  },
  callCircleGold: { backgroundColor: Colors.gold },
  callText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  backIcon: { color: Colors.gold, fontSize: 24 },
  tabBar: {
    flexDirection: "row",
    backgroundColor: "rgba(14, 14, 18, 0.94)",
    borderTopWidth: 1,
    borderColor: Colors.border,
    paddingVertical: 14,
    position: "relative",
  },
  tabBtn: { flex: 1, alignItems: "center", justifyContent: "center", zIndex: 2 },
  tabLabel: { fontSize: 11, color: Colors.textSecondary, fontWeight: "600" },
  tabActive: { color: Colors.gold, fontWeight: "700" },
  activePill: {
    backgroundColor: Colors.green,
    marginHorizontal: 16,
    marginTop: 6,
    borderRadius: 999,
    paddingVertical: 8,
    alignItems: "center",
  },
  activePillText: { color: "#0a0a0c", fontSize: 12, fontWeight: "700" },
  broadcastBanner: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 14,
    marginTop: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.goldBorder,
    backgroundColor: "rgba(212, 175, 55, 0.16)",
    padding: 12,
    gap: 10,
  },
  broadcastEmerg: {
    borderColor: Colors.red,
    backgroundColor: "rgba(255, 69, 58, 0.2)",
  },
  broadcastTitle: { color: Colors.gold, fontSize: 11, fontWeight: "700", letterSpacing: 0.6 },
  broadcastMsg: { color: Colors.textPrimary, fontSize: 12, marginTop: 2 },
  dismissBtn: { padding: 6 },
  dismissText: { color: Colors.textPrimary, fontSize: 14 },
  termToast: {
    marginHorizontal: 18,
    marginTop: 6,
    borderRadius: 10,
    backgroundColor: Colors.redBg,
    borderWidth: 1,
    borderColor: Colors.red,
    paddingVertical: 8,
    alignItems: "center",
  },
  termToastText: { color: Colors.red, fontSize: 12, fontWeight: "700" },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.8)", justifyContent: "center", padding: 24 },
  modalCard: {
    backgroundColor: Colors.surfaceSolid,
    borderWidth: 1,
    borderColor: Colors.goldBorder,
    borderRadius: 18,
    padding: 18,
    gap: 10,
  },
  modalInput: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: Colors.textPrimary,
    fontSize: 14,
  },
});
