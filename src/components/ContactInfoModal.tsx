import React from "react";
import {
  Modal,
  SafeAreaView,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { formatDuration, formatRelativeTime, type FavoriteAction } from "../services/phoneStore";
import { Colors } from "../theme";

export interface CallLogSummary {
  id: string;
  ts: number;
  direction: "in" | "out" | "missed";
  durationSec?: number;
}

interface Props {
  visible: boolean;
  name: string;
  number: string;
  email?: string;
  history: CallLogSummary[];
  isFavorite: boolean;
  isBlocked: boolean;
  onClose: () => void;
  onAction: (action: FavoriteAction) => void;
  onToggleFavorite: () => void;
  onToggleBlock: () => void;
}

export function ContactInfoModal({
  visible,
  name,
  number,
  email,
  history,
  isFavorite,
  isBlocked,
  onClose,
  onAction,
  onToggleFavorite,
  onToggleBlock,
}: Props) {
  const initial = (name || number || "?").trim().charAt(0).toUpperCase();

  const handleShare = () => {
    Share.share({ message: `${name || "Contact"}\n${number}${email ? `\n${email}` : ""}` }).catch(
      () => {}
    );
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={styles.root}>
        <View style={styles.topBar}>
          <TouchableOpacity onPress={onClose}>
            <Text style={styles.blueBtn}>Done</Text>
          </TouchableOpacity>
          <Text style={styles.topTitle}>Info</Text>
          <TouchableOpacity onPress={handleShare}>
            <Text style={styles.blueBtn}>Share</Text>
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.body}>
          {/* Contact Poster Header */}
          <View style={styles.poster}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{initial}</Text>
            </View>
            <Text style={styles.name}>{name || number}</Text>
            <Text style={styles.sub}>{number}</Text>
            {email ? <Text style={styles.sub}>{email}</Text> : null}
          </View>

          {/* Quick-Action Pills */}
          <View style={styles.actionsRow}>
            {(
              [
                { k: "message", label: "Message" },
                { k: "call", label: "Call" },
                { k: "video", label: "Video" },
                { k: "mail", label: "Mail" },
              ] as Array<{ k: FavoriteAction; label: string }>
            ).map((a) => (
              <TouchableOpacity
                key={a.k}
                style={styles.actionPill}
                onPress={() => onAction(a.k)}
              >
                <Text style={styles.actionLabel}>{a.label}</Text>
              </TouchableOpacity>
            ))}
          </View>

          {/* Call History */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>CALL HISTORY</Text>
            {history.length === 0 ? (
              <Text style={styles.muted}>No calls logged for this contact.</Text>
            ) : (
              history.map((h) => (
                <View key={h.id} style={styles.histRow}>
                  <Text
                    style={[
                      styles.histDir,
                      h.direction === "missed" ? { color: Colors.red } : null,
                    ]}
                  >
                    {h.direction === "in"
                      ? "Incoming"
                      : h.direction === "out"
                        ? "Outgoing"
                        : "Missed"}
                  </Text>
                  <Text style={styles.muted}>{formatRelativeTime(h.ts)}</Text>
                  <Text style={styles.muted}>
                    {h.durationSec ? formatDuration(h.durationSec) : "—"}
                  </Text>
                </View>
              ))
            )}
          </View>

          {/* Contact Controls */}
          <View style={styles.card}>
            <TouchableOpacity style={styles.listBtn} onPress={onToggleFavorite}>
              <Text style={styles.blueBtn}>
                {isFavorite ? "Remove from Favorites" : "Add to Favorites"}
              </Text>
            </TouchableOpacity>
            <View style={styles.divider} />
            <TouchableOpacity style={styles.listBtn} onPress={handleShare}>
              <Text style={styles.blueBtn}>Share Contact</Text>
            </TouchableOpacity>
            <View style={styles.divider} />
            <TouchableOpacity style={styles.listBtn} onPress={onToggleBlock}>
              <Text style={[styles.blueBtn, { color: Colors.red }]}>
                {isBlocked ? "Unblock Caller" : "Block This Caller"}
              </Text>
            </TouchableOpacity>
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
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  topTitle: { color: Colors.textPrimary, fontSize: 15, fontWeight: "600" },
  blueBtn: { color: Colors.blue, fontSize: 15, fontWeight: "500" },
  body: { padding: 18, gap: 16 },
  poster: {
    backgroundColor: "#0C221B",
    borderRadius: 24,
    paddingVertical: 28,
    paddingHorizontal: 20,
    alignItems: "center",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#1B4A3C",
  },
  avatar: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: "rgba(255,255,255,0.12)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  avatarText: { color: "#FFFFFF", fontSize: 38, fontWeight: "600" },
  name: { color: "#FFFFFF", fontSize: 26, fontWeight: "600" },
  sub: { color: "rgba(255,255,255,0.7)", fontSize: 14, marginTop: 3 },
  actionsRow: { flexDirection: "row", gap: 8 },
  actionPill: {
    flex: 1,
    backgroundColor: Colors.surface,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: "center",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  actionLabel: { color: Colors.blue, fontSize: 12, fontWeight: "600" },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    gap: 8,
  },
  cardTitle: { color: Colors.textSecondary, fontSize: 11, fontWeight: "700", letterSpacing: 1 },
  histRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 4 },
  histDir: { color: Colors.textPrimary, fontSize: 14, fontWeight: "500" },
  muted: { color: Colors.textSecondary, fontSize: 13 },
  listBtn: { paddingVertical: 8 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: Colors.border },
});
