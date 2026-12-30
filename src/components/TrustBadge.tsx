import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import type { CallerIdResult } from "../services/callerId";
import { Colors } from "../theme";

interface Props {
  result: CallerIdResult;
  compact?: boolean;
  onReport?: (action: "spam" | "safe") => void;
  reporting?: boolean;
}

export function TrustBadge({ result, compact = false, onReport, reporting = false }: Props) {
  const isVerified = result.status === "VERIFIED";
  const isSpam = result.status === "SPAM";

  const label = isVerified
    ? "VERIFIED"
    : isSpam
      ? "SPAM / SUSPECTED"
      : "UNKNOWN";

  const badgeColor = isVerified ? Colors.gold : isSpam ? Colors.spam : Colors.textSecondary;
  const bgColor = isVerified
    ? "rgba(212,175,55,0.12)"
    : isSpam
      ? Colors.spamBg
      : Colors.unknownBg;

  return (
    <View style={[styles.card, { borderColor: badgeColor, backgroundColor: bgColor }]}>
      <View style={styles.row}>
        <Text style={[styles.badge, { color: badgeColor }]}>{label}</Text>
        {result.cached ? <Text style={styles.meta}>offline cache</Text> : null}
      </View>

      <Text style={styles.owner}>
        {result.ownerName ? result.ownerName : isVerified ? result.number : "Unverified number"}
      </Text>
      <Text style={styles.meta}>
        {result.number}
        {result.spamReports > 0 ? ` · ${result.spamReports} spam report(s)` : ""}
      </Text>

      {!compact && onReport ? (
        <View style={styles.actions}>
          <TouchableOpacity
            disabled={reporting}
            style={[styles.btn, styles.spamBtn]}
            onPress={() => onReport("spam")}
          >
            <Text style={styles.spamText}>Report Spam</Text>
          </TouchableOpacity>
          <TouchableOpacity
            disabled={reporting}
            style={[styles.btn, styles.safeBtn]}
            onPress={() => onReport("safe")}
          >
            <Text style={styles.safeText}>Mark Safe</Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  badge: { fontSize: 10, fontWeight: "700", letterSpacing: 1.4 },
  owner: { fontSize: 15, fontWeight: "600", color: Colors.textPrimary },
  meta: { fontSize: 11, color: Colors.textSecondary },
  actions: { flexDirection: "row", gap: 8, marginTop: 8 },
  btn: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: "center", borderWidth: 1 },
  spamBtn: { borderColor: Colors.spam, backgroundColor: "rgba(180,83,83,0.12)" },
  safeBtn: { borderColor: Colors.goldMuted, backgroundColor: "rgba(212,175,55,0.1)" },
  spamText: { fontSize: 12, fontWeight: "600", color: Colors.spam },
  safeText: { fontSize: 12, fontWeight: "600", color: Colors.gold },
});
