import React, { useRef, useState } from "react";
import {
  Animated,
  PanResponder,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { MorphCallSurface, WaveformRing } from "../lib/motion";
import { TrustBadge } from "./TrustBadge";
import type { CallerIdResult } from "../services/callerId";
import { Colors } from "../theme";

interface Props {
  peer: CallerIdResult;
  lockedStyle?: boolean;
  screeningNote?: string | null;
  reportBusy?: boolean;
  onAccept: () => void;
  onDecline: () => void;
  onQuickReply: (text: string) => void;
  onScreenCall: () => void;
  onReport: (action: "spam" | "safe") => void;
}

const SLIDE_TRACK = 260;
const SLIDE_KNOB = 60;
const MAX_SLIDE = SLIDE_TRACK - SLIDE_KNOB - 8;

export function IncomingCallView({
  peer,
  lockedStyle = true,
  screeningNote,
  reportBusy,
  onAccept,
  onDecline,
  onQuickReply,
  onScreenCall,
  onReport,
}: Props) {
  const slideX = useRef(new Animated.Value(0)).current;
  const [showReplies, setShowReplies] = useState(false);

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderMove: (_, g) => {
        const clamped = Math.max(0, Math.min(MAX_SLIDE, g.dx));
        slideX.setValue(clamped);
      },
      onPanResponderRelease: (_, g) => {
        if (g.dx > MAX_SLIDE * 0.72) {
          onAccept();
        } else {
          Animated.spring(slideX, { toValue: 0, useNativeDriver: false }).start();
        }
      },
    })
  ).current;

  return (
    <SafeAreaView style={styles.root}>
      <MorphCallSurface>
      {/* Contact Poster Backdrop */}
      <View style={styles.posterBg}>
        <Text style={styles.eyebrow}>INCOMING CALL · VOIP</Text>
        <View style={{ marginVertical: 14 }}>
          <WaveformRing active={true} muted={false} size={136} />
        </View>
        <Text style={styles.callerName}>{peer.ownerName || peer.number}</Text>
        <Text style={styles.callerNum}>{peer.number}</Text>

        <View style={styles.badgeWrap}>
          <TrustBadge result={peer} reporting={reportBusy} onReport={onReport} />
        </View>

        {screeningNote ? (
          <View style={styles.screeningCard}>
            <Text style={styles.screeningLabel}>LIVE VOICEMAIL / SCREENING</Text>
            <Text style={styles.screeningText}>{screeningNote}</Text>
          </View>
        ) : null}
      </View>

      {/* Quick Actions */}
      <View style={styles.bottom}>
        {showReplies ? (
          <View style={styles.replySheet}>
            {["I'm busy — call you back soon.", "On my way.", "Can I text you?"].map((msg) => (
              <TouchableOpacity
                key={msg}
                style={styles.replyRow}
                onPress={() => onQuickReply(msg)}
              >
                <Text style={styles.replyText}>{msg}</Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : (
          <View style={styles.quickRow}>
            <TouchableOpacity style={styles.quickBtn} onPress={() => onQuickReply("Remind me to call back.")}>
              <Text style={styles.quickLabel}>Remind Me</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.quickBtn} onPress={onScreenCall}>
              <Text style={styles.quickLabel}>Voicemail Screen</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.quickBtn} onPress={() => setShowReplies(true)}>
              <Text style={styles.quickLabel}>Message</Text>
            </TouchableOpacity>
          </View>
        )}

        {lockedStyle ? (
          <View style={styles.slideWrap}>
            <View style={styles.slideTrack}>
              <Text style={styles.slideHint}>slide to answer</Text>
              <Animated.View
                {...pan.panHandlers}
                style={[styles.slideKnob, { transform: [{ translateX: slideX }] }]}
              >
                <Text style={styles.knobIcon}>📞</Text>
              </Animated.View>
            </View>
            <TouchableOpacity style={styles.declineLink} onPress={onDecline}>
              <Text style={{ color: Colors.red, fontSize: 14, fontWeight: "600" }}>Decline</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.circlesRow}>
            <TouchableOpacity style={[styles.circleBtn, { backgroundColor: Colors.red }]} onPress={onDecline}>
              <Text style={styles.circleLabel}>Decline</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.circleBtn, { backgroundColor: Colors.green }]} onPress={onAccept}>
              <Text style={styles.circleLabel}>Accept</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
      </MorphCallSurface>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.obsidian, justifyContent: "space-between" },
  posterBg: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 24, gap: 8 },
  eyebrow: { color: "rgba(255,255,255,0.65)", fontSize: 12, letterSpacing: 2, fontWeight: "600" },
  avatar: {
    width: 100,
    height: 100,
    borderRadius: 50,
    backgroundColor: "rgba(255,255,255,0.12)",
    alignItems: "center",
    justifyContent: "center",
    marginVertical: 10,
  },
  avatarText: { color: "#FFFFFF", fontSize: 42, fontWeight: "600" },
  callerName: { color: "#FFFFFF", fontSize: 32, fontWeight: "600", textAlign: "center" },
  callerNum: { color: "rgba(255,255,255,0.72)", fontSize: 16 },
  badgeWrap: { width: "100%", marginTop: 12 },
  screeningCard: {
    width: "100%",
    backgroundColor: "rgba(28,28,30,0.85)",
    borderRadius: 14,
    padding: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.blue,
    marginTop: 8,
  },
  screeningLabel: { color: Colors.blue, fontSize: 10, fontWeight: "700", letterSpacing: 1 },
  screeningText: { color: "#FFFFFF", fontSize: 13, marginTop: 4 },
  bottom: { paddingHorizontal: 24, paddingBottom: 32, gap: 22 },
  quickRow: { flexDirection: "row", justifyContent: "space-around" },
  quickBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.1)",
  },
  quickLabel: { color: "#FFFFFF", fontSize: 12, fontWeight: "500" },
  replySheet: { backgroundColor: Colors.surface, borderRadius: 16, overflow: "hidden" },
  replyRow: { padding: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  replyText: { color: "#FFFFFF", fontSize: 14, textAlign: "center" },
  slideWrap: { alignItems: "center", gap: 16 },
  slideTrack: {
    width: SLIDE_TRACK,
    height: SLIDE_KNOB + 8,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.16)",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  slideHint: { color: "rgba(255,255,255,0.75)", fontSize: 16, textAlign: "center", paddingLeft: 36 },
  slideKnob: {
    position: "absolute",
    left: 4,
    width: SLIDE_KNOB,
    height: SLIDE_KNOB,
    borderRadius: SLIDE_KNOB / 2,
    backgroundColor: Colors.green,
    alignItems: "center",
    justifyContent: "center",
  },
  knobIcon: { fontSize: 24 },
  declineLink: { paddingVertical: 6 },
  circlesRow: { flexDirection: "row", justifyContent: "space-around" },
  circleBtn: { width: 78, height: 78, borderRadius: 39, alignItems: "center", justifyContent: "center" },
  circleLabel: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
});
