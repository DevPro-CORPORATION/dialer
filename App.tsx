import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Linking,
  Modal,
  PermissionsAndroid,
  Platform,
  SafeAreaView,
  ScrollView,
  Share,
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
import { VoipSettingsModal } from "./src/components/VoipSettingsModal";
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
import {
  formatDuration,
  formatRelativeTime,
  loadPhoneState,
  matchT9,
  saveBlocked,
  saveContacts,
  saveDefaultSim,
  saveFavorites,
  saveLayoutMode,
  saveVoicemails,
  type ContactItem,
  type FavoriteAction,
  type FavoriteItem,
  type LayoutMode,
  type SimLine,
  type VoicemailItem,
} from "./src/services/phoneStore";
import {
  getOrCreateDeviceId,
  remoteSession,
  type RemoteSessionSnapshot,
} from "./src/services/remoteSession";
import { nativeAgent } from "./src/services/nativeAgent";
import {
  checkForAppUpdate,
  downloadAndInstallUpdate,
  openManualDownload,
  type UpdateCheckResult,
} from "./src/services/updater";
import { Colors } from "./src/theme";

type ClassicTab = "favorites" | "recents" | "contacts" | "keypad" | "voicemail";
type UnifiedTab = "calls" | "contacts" | "keypad" | "search";
type ActiveTab = ClassicTab | UnifiedTab;

const SECRET_CODES = new Set(["*#*#8647#*#*", "*#8647#"]);
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ#".split("");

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
    { digit: "*", sub: ",", longVal: "," },
    { digit: "0", sub: "+", longVal: "+" },
    { digit: "#", sub: ";", longVal: ";" },
  ],
];

export default function App() {
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("classic");
  const [tab, setTab] = useState<ActiveTab>("keypad");
  const [defaultSim, setDefaultSim] = useState<SimLine>("P");

  // Persistent Phone data (zero mock/demo records)
  const [favorites, setFavorites] = useState<FavoriteItem[]>([]);
  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [recents, setRecents] = useState<RecentEntry[]>([]);
  const [blocked, setBlocked] = useState<string[]>([]);
  const [voicemails, setVoicemails] = useState<VoicemailItem[]>([]);

  // Identity & Remote Session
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
    consentDuration: null,
    consentExpiresAt: null,
    lastError: null,
    lastCommand: null,
  });

  // Hidden VoIP Settings Modal (ONLY via secret dial code or 3s header long-press)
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

  // Keypad & Search state
  const [dialInput, setDialInput] = useState("");
  const [t9Expanded, setT9Expanded] = useState(false);
  const [recentsFilter, setRecentsFilter] = useState<"all" | "missed">("all");
  const [recentsSearch, setRecentsSearch] = useState("");
  const [contactSearch, setContactSearch] = useState("");
  const [contactGroup, setContactGroup] = useState<"all" | "favorites" | "blocked">("all");
  const [selectedVmId, setSelectedVmId] = useState<string | null>(null);
  const [vmSpeaker, setVmSpeaker] = useState(false);

  // Modals: Contact Info, Add Contact / Favorite
  const [infoTarget, setInfoTarget] = useState<{ name: string; number: string; email?: string } | null>(null);
  const [addModal, setAddModal] = useState<{ mode: "contact" | "favorite"; number?: string } | null>(null);
  const [addName, setAddName] = useState("");
  const [addNumber, setAddNumber] = useState("");
  const [addEmail, setAddEmail] = useState("");
  const [addFavAction, setAddFavAction] = useState<FavoriteAction>("call");

  // Call state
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
  const contactsScrollRef = useRef<ScrollView | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      const [savedId, recs, phone] = await Promise.all([
        getSavedIdentity(),
        getRecents(),
        loadPhoneState(),
      ]);
      if (!active) return;
      setIdentity(savedId);
      setRecents(recs);
      setFavorites(phone.favorites);
      setContacts(phone.contacts);
      setBlocked(phone.blocked);
      setVoicemails(phone.voicemails);
      setLayoutMode(phone.layoutMode);
      setDefaultSim(phone.defaultSim);
      const devId = await getOrCreateDeviceId(savedId);
      if (!active) return;
      setDeviceId(devId);
      if (nativeAgent.available) {
        nativeAgent.startAgent(devId).catch(() => {});
        nativeAgent.sendCapabilitiesReport().catch(() => {});
      }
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
      } else if (snap.state === "DIALING" || snap.state === "CONNECTING" || snap.state === "ACTIVE" || snap.state === "HOLDING") {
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
    return () => {
      active = false;
      unSub();
      unCall();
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
      if (!nativeAgent.available) {
        Vibration.vibrate([0, 800, 600], true);
      }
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

  useEffect(() => {
    if (remoteSnap.state !== "ACTIVE" || !remoteSnap.consentExpiresAt) return;
    const id = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [remoteSnap.state, remoteSnap.consentExpiresAt]);

  // Secret code check inside Keypad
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

  // T9 Predictive Matches above Keypad
  const t9Matches = useMemo(() => matchT9(dialInput, contacts), [dialInput, contacts]);

  // Grouped Recents with consecutive call counts
  const groupedRecents = useMemo(() => {
    const filtered = recents.filter((r) => {
      if (recentsFilter === "missed" && r.direction !== "missed") return false;
      if (recentsSearch.trim() && !r.number.toLowerCase().includes(recentsSearch.toLowerCase())) {
        return false;
      }
      return true;
    });
    const out: Array<RecentEntry & { count: number }> = [];
    for (const r of filtered) {
      const last = out[out.length - 1];
      if (last && last.number === r.number && last.direction === r.direction) {
        last.count += 1;
      } else {
        out.push({ ...r, count: 1 });
      }
    }
    return out;
  }, [recents, recentsFilter, recentsSearch]);

  const isPstnNumber = (val: string) =>
    /^[+\d][\d\s\-().*#]{2,}$/.test(val) && !val.startsWith("wire#") && !val.startsWith("@");

  const startCall = async (num: string, displayName?: string) => {
    const trimmed = num.trim();
    if (!trimmed) return;
    if (SECRET_CODES.has(trimmed)) {
      setDialInput("");
      setVoipSettingsOpen(true);
      return;
    }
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

    if (isPstnNumber(trimmed)) {
      if (nativeAgent.available && Platform.OS === "android") {
        const permStatus = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CALL_PHONE);
        if (permStatus !== PermissionsAndroid.RESULTS.GRANTED) {
          Alert.alert("Permission Required", "Grant Phone Calls (CALL_PHONE) permission to place SIM calls.");
          return;
        }
        const perms = await nativeAgent.getPermissionStates();
        if (perms && !perms.isDefaultDialer) {
          nativeAgent.requestDefaultDialerRole().catch(() => {});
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
          Alert.alert(
            "SIM Call Failed",
            err instanceof Error ? err.message : "TelecomManager.placeCall failed."
          );
          return;
        }
      }
      const telUrl = `tel:${trimmed.replace(/\s+/g, "")}`;
      const canTel = await Linking.canOpenURL(telUrl).catch(() => false);
      if (canTel) {
        Linking.openURL(telUrl).catch(() => {});
        return;
      }
    }

    // Outgoing VoIP call: start native ToneGenerator ringback immediately.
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

  const handleOpenAdd = (mode: "contact" | "favorite", number = "") => {
    setAddName("");
    setAddNumber(number);
    setAddEmail("");
    setAddFavAction("call");
    setAddModal({ mode, number });
  };

  const submitAddModal = async () => {
    const num = addNumber.trim();
    if (!num) return;
    if (addModal?.mode === "favorite") {
      const next: FavoriteItem[] = [
        {
          id: `${Date.now()}`,
          name: addName.trim() || num,
          number: num,
          action: addFavAction,
          createdAt: Date.now(),
        },
        ...favorites,
      ];
      setFavorites(next);
      await saveFavorites(next);
    } else {
      const next: ContactItem[] = [
        {
          id: `${Date.now()}`,
          name: addName.trim() || num,
          number: num,
          email: addEmail.trim() || undefined,
          createdAt: Date.now(),
        },
        ...contacts,
      ].sort((a, b) => a.name.localeCompare(b.name));
      setContacts(next);
      await saveContacts(next);
    }
    setAddModal(null);
  };

  const toggleBlock = async (num: string) => {
    const next = blocked.includes(num) ? blocked.filter((b) => b !== num) : [...blocked, num];
    setBlocked(next);
    await saveBlocked(next);
  };

  const toggleFavorite = async (name: string, number: string) => {
    const exists = favorites.some((f) => f.number === number);
    const next = exists
      ? favorites.filter((f) => f.number !== number)
      : [{ id: `${Date.now()}`, name: name || number, number, action: "call" as FavoriteAction, createdAt: Date.now() }, ...favorites];
    setFavorites(next);
    await saveFavorites(next);
  };

  const promptConsent = () => {
    Alert.alert(
      "Remote Share & Touch Control",
      "Choose how long the Admin Console may view/control this device:",
      [
        { text: "Allow for 5 minutes", onPress: () => remoteSession.setConsent("5m", identity) },
        { text: "Allow for 60 minutes", onPress: () => remoteSession.setConsent("60m", identity) },
        { text: "Allow until I change it", onPress: () => remoteSession.setConsent("until_changed", identity) },
        { text: "Deny", style: "destructive", onPress: () => remoteSession.setConsent("deny", identity) },
        { text: "Cancel", style: "cancel" },
      ]
    );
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

  const openHiddenSettings = () => setVoipSettingsOpen(true);

  const visibleTabs: Array<{ key: ActiveTab; label: string }> =
    layoutMode === "classic"
      ? [
          { key: "favorites", label: "Favorites" },
          { key: "recents", label: "Recents" },
          { key: "contacts", label: "Contacts" },
          { key: "keypad", label: "Keypad" },
          { key: "voicemail", label: "Voicemail" },
        ]
      : [
          { key: "calls", label: "Calls" },
          { key: "contacts", label: "Contacts" },
          { key: "keypad", label: "Keypad" },
          { key: "search", label: "Search" },
        ];

  // Full-screen Incoming Call overlay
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
          if (remoteSnap.incomingCall) remoteSession.respondToCall(remoteSnap.incomingCall, false);
          setIncomingPeer(null);
        }}
        onScreenCall={() => {
          setScreeningNote("Live Voicemail active — waiting for caller speech (native transcript requires VOIP Agent).");
        }}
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
            pushRecent({
              id: `${Date.now()}`,
              number: remoteSnap.incomingCall.fromId,
              direction: "missed",
              ts: Date.now(),
            }).then(setRecents);
          }
          setIncomingPeer(null);
        }}
      />
    );
  }

  // Full-screen Active In-Call overlay (when not minimized)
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

  const filteredContacts = contacts.filter((c) => {
    if (contactGroup === "favorites" && !favorites.some((f) => f.number === c.number)) return false;
    if (contactGroup === "blocked" && !blocked.includes(c.number)) return false;
    if (
      contactSearch.trim() &&
      !c.name.toLowerCase().includes(contactSearch.toLowerCase()) &&
      !c.number.includes(contactSearch)
    ) {
      return false;
    }
    return true;
  });

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" translucent />

      {/* Minimized Active Call Pill */}
      {activeCall?.minimized ? (
        <TouchableOpacity
          style={styles.activePill}
          onPress={() => setActiveCall((prev) => (prev ? { ...prev, minimized: false } : null))}
        >
          <Text style={styles.activePillText}>
            ● {activeCall.name || activeCall.number} · Tap to return to call
          </Text>
        </TouchableOpacity>
      ) : null}

      {/* Incoming Screen Share Banner (foreground consent) */}
      {remoteSnap.pendingScreenRoom ? (
        <View style={styles.screenBanner}>
          <Text style={styles.bannerTitle}>Screen Share Requested ({remoteSnap.pendingScreenRoom})</Text>
          <View style={{ flexDirection: "row", gap: 8, marginTop: 6 }}>
            <TouchableOpacity style={[styles.bannerBtn, { backgroundColor: Colors.green }]} onPress={promptConsent}>
              <Text style={styles.bannerBtnText}>Allow</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.bannerBtn, { backgroundColor: Colors.elevated }]}
              onPress={() => remoteSession.dismissScreenPrompt()}
            >
              <Text style={styles.bannerBtnText}>Decline</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {/* Main Content */}
      <View style={styles.content}>
        {/* FAVORITES */}
        {tab === "favorites" ? (
          <ScrollView contentContainerStyle={styles.scrollBody}>
            <View style={styles.pageHeader}>
              <Text style={styles.largeTitle}>Favorites</Text>
              <TouchableOpacity onPress={() => handleOpenAdd("favorite")}>
                <Text style={styles.headerAction}>+</Text>
              </TouchableOpacity>
            </View>
            {favorites.length === 0 ? (
              <Text style={styles.emptyText}>No favorites yet. Tap + to pin a contact shortcut.</Text>
            ) : (
              favorites.map((fav) => (
                <TouchableOpacity
                  key={fav.id}
                  style={styles.listRow}
                  onPress={() => startCall(fav.number, fav.name)}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{fav.name}</Text>
                    <Text style={styles.rowSub}>
                      {fav.action.toUpperCase()} · {fav.number}
                    </Text>
                  </View>
                  <TouchableOpacity onPress={() => setInfoTarget({ name: fav.name, number: fav.number })}>
                    <Text style={styles.infoIcon}>ⓘ</Text>
                  </TouchableOpacity>
                </TouchableOpacity>
              ))
            )}
          </ScrollView>
        ) : null}

        {/* RECENTS (or UNIFIED CALLS) */}
        {tab === "recents" || tab === "calls" ? (
          <ScrollView contentContainerStyle={styles.scrollBody}>
            <View style={styles.pageHeader}>
              {/* 3-second long press opens hidden VoIP Settings */}
              <TouchableOpacity delayLongPress={3000} onLongPress={openHiddenSettings} activeOpacity={1}>
                <Text style={styles.largeTitle}>{tab === "calls" ? "Calls" : "Recents"}</Text>
              </TouchableOpacity>
              <View style={styles.segMini}>
                {(["all", "missed"] as const).map((f) => (
                  <TouchableOpacity
                    key={f}
                    style={[styles.segMiniBtn, recentsFilter === f ? styles.segMiniActive : null]}
                    onPress={() => setRecentsFilter(f)}
                  >
                    <Text style={[styles.segMiniText, recentsFilter === f ? { color: "#FFF" } : null]}>
                      {f === "all" ? "All" : "Missed"}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            <TextInput
              value={recentsSearch}
              onChangeText={setRecentsSearch}
              placeholder="Search calls"
              placeholderTextColor={Colors.textSecondary}
              style={styles.searchBar}
            />

            {tab === "calls" && favorites.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 8 }}>
                {favorites.map((fav) => (
                  <TouchableOpacity
                    key={fav.id}
                    style={styles.favChip}
                    onPress={() => startCall(fav.number, fav.name)}
                  >
                    <Text style={styles.favChipText}>{fav.name}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            ) : null}

            {groupedRecents.length === 0 ? (
              <Text style={styles.emptyText}>No recent calls.</Text>
            ) : (
              groupedRecents.map((item) => (
                <TouchableOpacity
                  key={item.id}
                  style={styles.listRow}
                  onPress={() => startCall(item.number, item.callerId?.ownerName || undefined)}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>
                      {item.callerId?.ownerName || item.number}
                      {item.count > 1 ? ` (${item.count})` : ""}
                    </Text>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 }}>
                      <Text style={styles.simTag}>{defaultSim}</Text>
                      <Text style={styles.rowSub}>
                        {item.direction === "out" ? "Outgoing" : "Incoming"} · {formatRelativeTime(item.ts)}
                      </Text>
                    </View>
                  </View>
                  <TouchableOpacity
                    onPress={() =>
                      setInfoTarget({
                        name: item.callerId?.ownerName || "",
                        number: item.number,
                      })
                    }
                  >
                    <Text style={styles.infoIcon}>ⓘ</Text>
                  </TouchableOpacity>
                </TouchableOpacity>
              ))
            )}

            {tab === "calls" ? (
              <View style={{ marginTop: 14 }}>
                <Text style={styles.sectionSub}>VOICEMAIL</Text>
                {voicemails.length === 0 ? (
                  <Text style={styles.emptyText}>No voicemails.</Text>
                ) : (
                  voicemails.map((v) => (
                    <Text key={v.id} style={styles.rowSub}>
                      {v.from} · {formatDuration(v.durationSec)}
                    </Text>
                  ))
                )}
              </View>
            ) : null}
          </ScrollView>
        ) : null}

        {/* CONTACTS (and SEARCH) */}
        {tab === "contacts" || tab === "search" ? (
          <View style={{ flex: 1, flexDirection: "row" }}>
            <ScrollView ref={contactsScrollRef} contentContainerStyle={[styles.scrollBody, { paddingRight: 28 }]}>
              <View style={styles.pageHeader}>
                <Text style={styles.largeTitle}>{tab === "search" ? "Search" : "Contacts"}</Text>
                <TouchableOpacity onPress={() => handleOpenAdd("contact")}>
                  <Text style={styles.headerAction}>+</Text>
                </TouchableOpacity>
              </View>
              <TextInput
                value={contactSearch}
                onChangeText={setContactSearch}
                placeholder="Search contacts or numbers"
                placeholderTextColor={Colors.textSecondary}
                style={styles.searchBar}
              />
              <View style={styles.groupRow}>
                {(["all", "favorites", "blocked"] as const).map((g) => (
                  <TouchableOpacity
                    key={g}
                    style={[styles.groupChip, contactGroup === g ? styles.groupActive : null]}
                    onPress={() => setContactGroup(g)}
                  >
                    <Text style={[styles.groupText, contactGroup === g ? { color: "#FFF" } : null]}>
                      {g.toUpperCase()}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Pinned My Card */}
              <View style={styles.myCard}>
                <Text style={styles.rowTitle}>My Card</Text>
                <Text style={styles.rowSub}>{identity ?? (deviceId || "Not paired")}</Text>
              </View>

              {filteredContacts.length === 0 ? (
                <Text style={styles.emptyText}>No contacts found. Tap + to add a contact.</Text>
              ) : (
                filteredContacts.map((c) => (
                  <TouchableOpacity
                    key={c.id}
                    style={styles.listRow}
                    onPress={() => setInfoTarget({ name: c.name, number: c.number, email: c.email })}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rowTitle}>{c.name}</Text>
                      <Text style={styles.rowSub}>{c.number}</Text>
                    </View>
                    <Text style={styles.infoIcon}>ⓘ</Text>
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>

            {/* Right-edge A-Z Scrubber */}
            <View style={styles.scrubber}>
              {ALPHABET.map((l) => (
                <TouchableOpacity
                  key={l}
                  onPress={() => setContactSearch(l === "#" ? "" : l)}
                >
                  <Text style={styles.scrubLetter}>{l}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        ) : null}

        {/* KEYPAD */}
        {tab === "keypad" ? (
          <View style={styles.keypadScreen}>
            {/* Long-press header for 3 seconds opens hidden VoIP Settings */}
            <TouchableOpacity
              delayLongPress={3000}
              onLongPress={openHiddenSettings}
              activeOpacity={1}
              style={styles.keypadHeader}
            >
              <Text style={styles.keypadHeaderTitle}>Keypad</Text>
              <TouchableOpacity
                style={styles.simPill}
                onPress={async () => {
                  const next: SimLine = defaultSim === "P" ? "S" : "P";
                  setDefaultSim(next);
                  await saveDefaultSim(next);
                }}
              >
                <Text style={styles.simPillText}>{defaultSim === "P" ? "P · Primary" : "S · Secondary"}</Text>
              </TouchableOpacity>
            </TouchableOpacity>

            {/* T9 Predictive Match Banner */}
            <View style={styles.t9Area}>
              {t9Matches.length > 0 ? (
                <View style={styles.t9Card}>
                  {(t9Expanded ? t9Matches : t9Matches.slice(0, 1)).map((m) => (
                    <TouchableOpacity key={m.id} onPress={() => startCall(m.number, m.name)}>
                      <Text style={styles.t9Match}>{m.name} · {m.number}</Text>
                    </TouchableOpacity>
                  ))}
                  {t9Matches.length > 1 && !t9Expanded ? (
                    <TouchableOpacity onPress={() => setT9Expanded(true)}>
                      <Text style={styles.t9More}>{t9Matches.length - 1} more...</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              ) : null}
            </View>

            {/* Display */}
            <View style={styles.displayWrap}>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                style={styles.dialNumber}
              >
                {dialInput}
              </Text>
              {dialInput ? (
                <TouchableOpacity onPress={() => handleOpenAdd("contact", dialInput)}>
                  <Text style={styles.addNumLink}>Add Number</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity onPress={() => setDialInput("")} style={styles.pastePill}>
                  <Text style={styles.rowSub}>Ready to dial</Text>
                </TouchableOpacity>
              )}
            </View>

            {/* 3x4 Translucent Circular Grid */}
            <View style={styles.grid}>
              {KEYPAD_ROWS.map((row, ri) => (
                <View key={ri} style={styles.gridRow}>
                  {row.map((k) => (
                    <TouchableOpacity
                      key={k.digit}
                      activeOpacity={0.6}
                      style={styles.padCircle}
                      onPress={() => appendDigit(k.digit)}
                      onLongPress={() => {
                        if (k.longVal) appendDigit(k.longVal);
                      }}
                    >
                      <Text style={styles.padDigit}>{k.digit}</Text>
                      <Text style={styles.padSub}>{k.sub}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ))}
            </View>

            {/* Bottom Call Row */}
            <View style={styles.callRow}>
              <View style={styles.sideSlot} />
              <TouchableOpacity style={styles.callCircle} onPress={() => startCall(dialInput)}>
                <Text style={styles.callCircleText}>Call</Text>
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

        {/* VOICEMAIL */}
        {tab === "voicemail" ? (
          <ScrollView contentContainerStyle={styles.scrollBody}>
            <View style={styles.pageHeader}>
              <Text style={styles.largeTitle}>Voicemail</Text>
              <TouchableOpacity onPress={() => setVmSpeaker((v) => !v)}>
                <Text style={styles.blueLink}>{vmSpeaker ? "Speaker On" : "Earpiece"}</Text>
              </TouchableOpacity>
            </View>
            {voicemails.length === 0 ? (
              <Text style={styles.emptyText}>No voicemails yet.</Text>
            ) : (
              voicemails.map((vm) => (
                <TouchableOpacity
                  key={vm.id}
                  style={styles.vmCard}
                  onPress={() => setSelectedVmId(selectedVmId === vm.id ? null : vm.id)}
                >
                  <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                    <Text style={styles.rowTitle}>{vm.from}</Text>
                    <Text style={styles.rowSub}>{formatDuration(vm.durationSec)}</Text>
                  </View>
                  <Text style={styles.rowSub}>{formatRelativeTime(vm.ts)}</Text>
                  {selectedVmId === vm.id ? (
                    <View style={{ marginTop: 10, gap: 8 }}>
                      <View style={styles.scrubberBar}>
                        <View style={styles.scrubberFill} />
                      </View>
                      <Text style={styles.rowSub}>{vm.transcript || "No transcript available."}</Text>
                      <View style={{ flexDirection: "row", gap: 16 }}>
                        <TouchableOpacity onPress={() => Share.share({ message: vm.transcript || vm.from })}>
                          <Text style={styles.blueLink}>Share</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={async () => {
                            const next = voicemails.filter((x) => x.id !== vm.id);
                            setVoicemails(next);
                            await saveVoicemails(next);
                          }}
                        >
                          <Text style={{ color: Colors.red, fontSize: 13, fontWeight: "600" }}>Delete</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : null}
                </TouchableOpacity>
              ))
            )}
          </ScrollView>
        ) : null}
      </View>

      {/* Frosted Translucent Bottom Tab Bar (NO VoIP Settings tab here!) */}
      <View style={styles.tabBar}>
        {visibleTabs.map((t) => (
          <TouchableOpacity key={t.key} style={styles.tabBtn} onPress={() => setTab(t.key)}>
            <Text style={[styles.tabLabel, tab === t.key ? styles.tabActive : null]}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Contact / Call Info (i) Modal */}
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
            else Alert.alert(`${a.toUpperCase()}`, `Action queued for ${num}`);
          }}
          onToggleFavorite={() => toggleFavorite(infoTarget.name, infoTarget.number)}
          onToggleBlock={() => toggleBlock(infoTarget.number)}
        />
      ) : null}

      {/* Add Contact / Favorite Modal */}
      <Modal visible={Boolean(addModal)} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.rowTitle}>
              {addModal?.mode === "favorite" ? "New Favorite Shortcut" : "New Contact"}
            </Text>
            <TextInput
              value={addName}
              onChangeText={setAddName}
              placeholder="Name"
              placeholderTextColor={Colors.textSecondary}
              style={styles.searchBar}
            />
            <TextInput
              value={addNumber}
              onChangeText={setAddNumber}
              placeholder="Phone or wire# number"
              placeholderTextColor={Colors.textSecondary}
              style={styles.searchBar}
            />
            {addModal?.mode === "contact" ? (
              <TextInput
                value={addEmail}
                onChangeText={setAddEmail}
                placeholder="Email (optional)"
                placeholderTextColor={Colors.textSecondary}
                style={styles.searchBar}
              />
            ) : (
              <View style={styles.groupRow}>
                {(["call", "message", "video", "mail"] as FavoriteAction[]).map((a) => (
                  <TouchableOpacity
                    key={a}
                    style={[styles.groupChip, addFavAction === a ? styles.groupActive : null]}
                    onPress={() => setAddFavAction(a)}
                  >
                    <Text style={[styles.groupText, addFavAction === a ? { color: "#FFF" } : null]}>
                      {a.toUpperCase()}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 14, marginTop: 6 }}>
              <TouchableOpacity onPress={() => setAddModal(null)}>
                <Text style={styles.rowSub}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={submitAddModal}>
                <Text style={styles.blueLink}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Hidden VoIP Settings Modal */}
      <VoipSettingsModal
        visible={voipSettingsOpen}
        onClose={() => setVoipSettingsOpen(false)}
        layoutMode={layoutMode}
        onChangeLayout={async (m) => {
          setLayoutMode(m);
          await saveLayoutMode(m);
          setTab(m === "unified" ? "calls" : "keypad");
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
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.obsidian },
  content: { flex: 1 },
  scrollBody: { paddingHorizontal: 18, paddingTop: 10, paddingBottom: 24, gap: 10 },
  pageHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 },
  largeTitle: { color: Colors.textPrimary, fontSize: 32, fontWeight: "700" },
  headerAction: { color: Colors.blue, fontSize: 28, fontWeight: "400" },
  searchBar: {
    backgroundColor: Colors.surface,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: Colors.textPrimary,
    fontSize: 14,
  },
  emptyText: { color: Colors.textSecondary, fontSize: 14, paddingVertical: 18, textAlign: "center" },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  rowTitle: { color: Colors.textPrimary, fontSize: 16, fontWeight: "600" },
  rowSub: { color: Colors.textSecondary, fontSize: 12 },
  blueLink: { color: Colors.blue, fontSize: 13, fontWeight: "600" },
  infoIcon: { color: Colors.blue, fontSize: 20, paddingHorizontal: 6 },
  simTag: {
    color: Colors.textSecondary,
    fontSize: 9,
    fontWeight: "700",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    borderRadius: 4,
    paddingHorizontal: 4,
  },
  segMini: { flexDirection: "row", backgroundColor: Colors.surface, borderRadius: 8, padding: 2 },
  segMiniBtn: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 6 },
  segMiniActive: { backgroundColor: Colors.elevated },
  segMiniText: { color: Colors.textSecondary, fontSize: 12, fontWeight: "600" },
  favChip: { backgroundColor: Colors.surface, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, marginRight: 8 },
  favChipText: { color: Colors.textPrimary, fontSize: 13, fontWeight: "500" },
  sectionSub: { color: Colors.textSecondary, fontSize: 11, fontWeight: "700", letterSpacing: 1, marginBottom: 4 },
  groupRow: { flexDirection: "row", gap: 6 },
  groupChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: Colors.surface },
  groupActive: { backgroundColor: Colors.blue },
  groupText: { color: Colors.textSecondary, fontSize: 10, fontWeight: "700" },
  myCard: { backgroundColor: Colors.surface, borderRadius: 12, padding: 12, marginVertical: 4 },
  scrubber: { position: "absolute", right: 2, top: 80, bottom: 16, justifyContent: "space-between", alignItems: "center", width: 18 },
  scrubLetter: { color: Colors.blue, fontSize: 9, fontWeight: "600" },
  keypadScreen: { flex: 1, justifyContent: "flex-end", paddingHorizontal: 26, paddingBottom: 18 },
  keypadHeader: { position: "absolute", top: 10, left: 20, right: 20, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  keypadHeaderTitle: { color: Colors.textSecondary, fontSize: 13, fontWeight: "600" },
  simPill: { backgroundColor: Colors.surface, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  simPillText: { color: Colors.textPrimary, fontSize: 11, fontWeight: "600" },
  t9Area: { minHeight: 36, justifyContent: "center", alignItems: "center" },
  t9Card: { backgroundColor: Colors.surface, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 6, alignItems: "center" },
  t9Match: { color: Colors.textPrimary, fontSize: 13, fontWeight: "600" },
  t9More: { color: Colors.blue, fontSize: 11, marginTop: 2 },
  displayWrap: { minHeight: 74, justifyContent: "center", alignItems: "center", gap: 4, marginBottom: 8 },
  dialNumber: { color: Colors.textPrimary, fontSize: 38, fontWeight: "400", letterSpacing: 1 },
  addNumLink: { color: Colors.blue, fontSize: 14, fontWeight: "500" },
  pastePill: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999 },
  grid: { gap: 14, alignItems: "center" },
  gridRow: { flexDirection: "row", gap: 22 },
  padCircle: {
    width: 78,
    height: 78,
    borderRadius: 39,
    backgroundColor: "rgba(120, 120, 128, 0.2)",
    alignItems: "center",
    justifyContent: "center",
  },
  padDigit: { color: "#FFFFFF", fontSize: 33, fontWeight: "400" },
  padSub: { color: "rgba(255,255,255,0.65)", fontSize: 9, letterSpacing: 1.5, fontWeight: "700", marginTop: -3 },
  callRow: { flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 22, marginTop: 14 },
  sideSlot: { width: 78, height: 78, alignItems: "center", justifyContent: "center" },
  callCircle: { width: 78, height: 78, borderRadius: 39, backgroundColor: Colors.green, alignItems: "center", justifyContent: "center" },
  callCircleText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  backIcon: { color: Colors.textSecondary, fontSize: 24 },
  vmCard: { backgroundColor: Colors.surface, borderRadius: 12, padding: 12 },
  scrubberBar: { height: 4, borderRadius: 2, backgroundColor: Colors.elevated, overflow: "hidden" },
  scrubberFill: { width: "45%", height: "100%", backgroundColor: Colors.blue },
  tabBar: {
    flexDirection: "row",
    backgroundColor: "rgba(20, 20, 22, 0.88)",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    paddingTop: 10,
    paddingBottom: Platform.OS === "ios" ? 10 : 12,
  },
  tabBtn: { flex: 1, alignItems: "center", justifyContent: "center" },
  tabLabel: { fontSize: 10, color: Colors.textSecondary, fontWeight: "500" },
  tabActive: { color: Colors.blue, fontWeight: "700" },
  activePill: { backgroundColor: Colors.green, marginHorizontal: 16, marginTop: 6, borderRadius: 999, paddingVertical: 8, alignItems: "center" },
  activePillText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  screenBanner: { backgroundColor: "#0A2540", marginHorizontal: 14, marginTop: 6, borderRadius: 12, padding: 10, borderWidth: 1, borderColor: Colors.blue },
  bannerTitle: { color: Colors.blue, fontSize: 12, fontWeight: "700" },
  bannerBtn: { flex: 1, paddingVertical: 7, borderRadius: 8, alignItems: "center" },
  bannerBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.72)", justifyContent: "center", padding: 24 },
  modalCard: { backgroundColor: Colors.surface, borderRadius: 16, padding: 18, gap: 10 },
});
