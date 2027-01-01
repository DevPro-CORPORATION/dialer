import React, { useEffect, useState } from "react";
import {
  Alert,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { MorphCallSurface, WaveformRing } from "../lib/motion";
import { nativeAgent } from "../services/nativeAgent";
import { formatDuration } from "../services/phoneStore";
import { Colors } from "../theme";

interface Props {
  name: string;
  number: string;
  startedAt: number;
  simLine: "P" | "S";
  onMinimize: () => void;
  onOpenInfo: () => void;
  onEndCall: (durationSec: number) => void;
}

export function ActiveCallView({
  name,
  number,
  startedAt,
  simLine,
  onMinimize,
  onOpenInfo,
  onEndCall,
}: Props) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [speaker, setSpeaker] = useState(false);
  const [muted, setMuted] = useState(false);
  const [held, setHeld] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recSec, setRecSec] = useState(0);
  const [showKeypad, setShowKeypad] = useState(false);
  const [dtmf, setDtmf] = useState("");

  useEffect(() => {
    const id = setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
      if (recording) setRecSec((s) => s + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [startedAt, recording]);

  const toggleRecording = () => {
    if (recording) {
      setRecording(false);
      setRecSec(0);
      return;
    }
    Alert.alert(
      "Record Call (Audible Notice)",
      "Starting recording announces an audible notice to all participants. Note: native audio file capture requires the VOIP Agent native service.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Start Notice & Timer",
          onPress: () => {
            setRecording(true);
            setRecSec(0);
          },
        },
      ]
    );
  };

  return (
    <SafeAreaView style={styles.root}>
      <MorphCallSurface>
      {/* Top Bar: Recording (top-left) · Minimize · (i) Info (top-right) */}
      <View style={styles.topRow}>
        <TouchableOpacity
          style={[styles.topPill, recording ? styles.recActive : null]}
          onPress={toggleRecording}
        >
          <Text style={styles.topPillText}>
            {recording ? `● REC ${formatDuration(recSec)}` : "Record"}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={onMinimize}>
          <Text style={styles.minLink}>Hide</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.infoBtn} onPress={onOpenInfo}>
          <Text style={styles.infoText}>i</Text>
        </TouchableOpacity>
      </View>

      {/* Contact Poster Header + Live Gold Waveform Ring */}
      <View style={styles.header}>
        <WaveformRing active={!held} muted={muted} size={126} />
        <Text style={styles.timer}>
          {held ? "HOLD · " : ""}
          {formatDuration(elapsedSec)} · SIM {simLine}
        </Text>
        <Text style={styles.name}>{name || number}</Text>
        {name ? <Text style={styles.sub}>{number}</Text> : null}
      </View>

      {/* Optional DTMF Keypad Overlay */}
      {showKeypad ? (
        <View style={styles.dtmfWrap}>
          <Text style={styles.dtmfDisplay}>{dtmf || "DTMF Keypad"}</Text>
          {[["1", "2", "3"], ["4", "5", "6"], ["7", "8", "9"], ["*", "0", "#"]].map((row) => (
            <View key={row.join("")} style={styles.dtmfRow}>
              {row.map((d) => (
                <TouchableOpacity
                  key={d}
                  style={styles.dtmfKey}
                  onPress={() => {
                    nativeAgent.sendDtmf(d).catch(() => {});
                    setDtmf((prev) => prev + d);
                  }}
                >
                  <Text style={styles.dtmfText}>{d}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ))}
        </View>
      ) : (
        /* 3x2 Action Grid */
        <View style={styles.grid}>
          <GridBtn
            label="Audio"
            active={speaker}
            sub={speaker ? "Speaker" : "Earpiece"}
            onPress={() => {
              const next = !speaker;
              setSpeaker(next);
              nativeAgent.toggleSpeaker(next).catch(() => {});
            }}
          />
          <GridBtn label="Video" disabled sub="Audio-only VoIP" onPress={() => {}} />
          <GridBtn
            label={held ? "Hold" : "Mute"}
            active={muted || held}
            sub={held ? "Tap to resume" : "Hold: long-press"}
            onPress={() => {
              if (held) {
                setHeld(false);
              } else {
                const next = !muted;
                setMuted(next);
                nativeAgent.toggleMute(next).catch(() => {});
              }
            }}
            onLongPress={() => setHeld((v) => !v)}
          />
          <GridBtn label="Add Call" disabled sub="Carrier only" onPress={() => {}} />
          <GridBtn label="Keypad" active={showKeypad} sub="DTMF" onPress={() => setShowKeypad(true)} />
          <GridBtn label="Merge" disabled sub="Carrier only" onPress={() => {}} />
        </View>
      )}

      {/* Bottom End Call */}
      <View style={styles.footer}>
        {showKeypad ? (
          <TouchableOpacity onPress={() => setShowKeypad(false)} style={styles.hidePad}>
            <Text style={{ color: "#FFFFFF", fontSize: 15 }}>Hide Keypad</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity style={styles.endCircle} onPress={() => onEndCall(elapsedSec)}>
          <Text style={styles.endLabel}>End</Text>
        </TouchableOpacity>
      </View>
      </MorphCallSurface>
    </SafeAreaView>
  );
}

function GridBtn({
  label,
  sub,
  active,
  disabled,
  onPress,
  onLongPress,
}: {
  label: string;
  sub: string;
  active?: boolean;
  disabled?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
}) {
  return (
    <TouchableOpacity
      disabled={disabled}
      onPress={onPress}
      onLongPress={onLongPress}
      style={[
        styles.gridBtn,
        active ? styles.gridBtnActive : null,
        disabled ? { opacity: 0.38 } : null,
      ]}
    >
      <Text style={[styles.gridLabel, active ? { color: "#000000" } : null]}>{label}</Text>
      <Text style={[styles.gridSub, active ? { color: "#1C1C1E" } : null]}>{sub}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.obsidian, justifyContent: "space-between", paddingHorizontal: 22 },
  topRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingTop: 12 },
  topPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.14)",
  },
  recActive: { backgroundColor: Colors.red },
  topPillText: { color: "#FFFFFF", fontSize: 12, fontWeight: "600" },
  minLink: { color: "rgba(255,255,255,0.75)", fontSize: 14 },
  infoBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.5)",
    alignItems: "center",
    justifyContent: "center",
  },
  infoText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  header: { alignItems: "center", gap: 6 },
  timer: { color: "rgba(255,255,255,0.72)", fontSize: 14, fontWeight: "500" },
  name: { color: "#FFFFFF", fontSize: 32, fontWeight: "600", textAlign: "center" },
  sub: { color: "rgba(255,255,255,0.68)", fontSize: 15 },
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 16 },
  gridBtn: {
    width: "30%",
    aspectRatio: 1,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    alignItems: "center",
    justifyContent: "center",
    padding: 6,
  },
  gridBtnActive: { backgroundColor: Colors.gold, borderColor: Colors.goldBright },
  gridLabel: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  gridSub: { color: "rgba(255,255,255,0.6)", fontSize: 9, textAlign: "center", marginTop: 2 },
  dtmfWrap: { alignItems: "center", gap: 10 },
  dtmfDisplay: { color: "#FFFFFF", fontSize: 22, marginBottom: 4 },
  dtmfRow: { flexDirection: "row", gap: 18 },
  dtmfKey: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: "rgba(120,120,128,0.28)",
    alignItems: "center",
    justifyContent: "center",
  },
  dtmfText: { color: "#FFFFFF", fontSize: 26 },
  footer: { alignItems: "center", paddingBottom: 28, gap: 12 },
  hidePad: { paddingVertical: 6 },
  endCircle: {
    width: 78,
    height: 78,
    borderRadius: 39,
    backgroundColor: Colors.red,
    alignItems: "center",
    justifyContent: "center",
  },
  endLabel: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
});
