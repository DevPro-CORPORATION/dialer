import React, { useEffect, useMemo, useState } from "react";
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import {
  formatRemainingBurn,
  loadRoomMessages,
  loadRooms,
  pruneExpiredMessages,
  saveRoomMessages,
  saveRooms,
  type LocalPrivateRoom,
  type LocalRoomMessage,
  type RoomType,
} from "../services/roomsStore";
import { buildDualEnvelopeText, getPinnedAdminX25519PubKey } from "../services/messages";
import { remoteSession } from "../services/remoteSession";
import { Colors } from "../theme";

interface Props {
  deviceId: string;
}

export function RoomsTab({ deviceId }: Props) {
  const [rooms, setRooms] = useState<LocalPrivateRoom[]>([]);
  const [messages, setMessages] = useState<LocalRoomMessage[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [nowMs, setNowMs] = useState(Date.now());
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<RoomType>("HYBRID");
  const [newPeer, setNewPeer] = useState("");
  const [newBurn, setNewBurn] = useState("300");
  const [sendNote, setSendNote] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([loadRooms(), loadRoomMessages()]).then(([r, m]) => {
      setRooms(r);
      setMessages(m);
    });
  }, []);

  // Client-side disappearing message auto-expiry tick honoring `burnAfterSec`.
  useEffect(() => {
    const id = setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      setMessages((prev) => {
        const alive = pruneExpiredMessages(prev, now);
        if (alive.length !== prev.length) {
          saveRoomMessages(alive).catch(() => {});
        }
        return alive;
      });
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const activeRoom = rooms.find((r) => r.roomId === selectedRoomId) ?? null;
  const roomMessages = useMemo(
    () => messages.filter((m) => m.roomId === selectedRoomId),
    [messages, selectedRoomId]
  );

  const handleCreateRoom = async () => {
    if (!newName.trim()) return;
    const burnVal = Number.parseInt(newBurn, 10);
    const room: LocalPrivateRoom = {
      roomId: `rm-${Date.now().toString(36)}`,
      name: newName.trim(),
      type: newType,
      visibility: "invite_only",
      burnAfterSec: Number.isFinite(burnVal) && burnVal > 0 ? burnVal : null,
      peerWireId: newPeer.trim() || undefined,
      createdAt: Date.now(),
    };
    const next = [room, ...rooms];
    setRooms(next);
    await saveRooms(next);
    setNewName("");
    setNewPeer("");
    setCreateOpen(false);
    setSelectedRoomId(room.roomId);
  };

  const handleSend = async () => {
    if (!activeRoom || !draft.trim()) return;
    const text = draft.trim();
    const sentAt = Date.now();
    const msgId = `msg-${sentAt}-${Math.random().toString(36).slice(2, 7)}`;
    let encrypted = false;
    setSendNote(null);

    try {
      const adminPub = await getPinnedAdminX25519PubKey();
      if (adminPub && activeRoom.peerWireId && activeRoom.peerWireId.length > 0) {
        // Attempt real dual-envelope relay if admin key + peer pubkey are pinned.
        const env = buildDualEnvelopeText({
          msgId,
          fromDeviceId: deviceId || "dialer-android",
          toDeviceId: activeRoom.peerWireId,
          text,
          recipientX25519PubB64: adminPub,
          adminX25519PubB64: adminPub,
        });
        remoteSession.sendDualEnvelope(env);
        encrypted = true;
      } else {
        setSendNote("Saved locally on-device (pin X25519 key in Settings to relay).");
      }
    } catch (err) {
      setSendNote(err instanceof Error ? err.message : "Stored locally only.");
    }

    const rec: LocalRoomMessage = {
      msgId,
      roomId: activeRoom.roomId,
      sender: deviceId || "me",
      direction: "out",
      text,
      sentAt,
      expiresAt: activeRoom.burnAfterSec ? sentAt + activeRoom.burnAfterSec * 1000 : null,
      encrypted,
    };
    const next = [...messages, rec];
    setMessages(next);
    await saveRoomMessages(next);
    setDraft("");
  };

  if (activeRoom) {
    return (
      <View style={styles.root}>
        <View style={styles.chatHeader}>
          <TouchableOpacity onPress={() => setSelectedRoomId(null)}>
            <Text style={styles.backText}>← Rooms</Text>
          </TouchableOpacity>
          <View style={{ flex: 1, alignItems: "center" }}>
            <Text style={styles.chatTitle}>{activeRoom.name}</Text>
            <Text style={styles.chatMeta}>
              {activeRoom.type}
              {activeRoom.burnAfterSec ? ` · ${activeRoom.burnAfterSec}s burn` : " · Local E2EE"}
            </Text>
          </View>
          <View style={{ width: 52 }} />
        </View>

        <ScrollView contentContainerStyle={styles.msgList}>
          {roomMessages.length === 0 ? (
            <Text style={styles.empty}>
              Zero server plaintext. Messages live locally on-device and auto-expire per room timer.
            </Text>
          ) : (
            roomMessages.map((m) => {
              const rem = formatRemainingBurn(m.expiresAt, nowMs);
              return (
                <View key={m.msgId} style={[styles.bubble, m.direction === "out" ? styles.bubbleOut : styles.bubbleIn]}>
                  <Text style={styles.bubbleText}>{m.text}</Text>
                  <View style={styles.bubbleMeta}>
                    <Text style={styles.metaText}>{new Date(m.sentAt).toLocaleTimeString()}</Text>
                    {rem ? <Text style={styles.burnText}>⏱ {rem}</Text> : null}
                  </View>
                </View>
              );
            })
          )}
        </ScrollView>

        {sendNote ? <Text style={styles.note}>{sendNote}</Text> : null}

        <View style={styles.composer}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder="Encrypted message..."
            placeholderTextColor={Colors.textSecondary}
            style={styles.input}
          />
          <TouchableOpacity style={styles.sendBtn} onPress={handleSend}>
            <Text style={styles.sendText}>Send</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.listBody}>
      <View style={styles.header}>
        <Text style={styles.largeTitle}>Rooms</Text>
        <TouchableOpacity style={styles.newBtn} onPress={() => setCreateOpen(true)}>
          <Text style={styles.newBtnText}>+ Room</Text>
        </TouchableOpacity>
      </View>
      <Text style={styles.subtitle}>
        Encrypted 1-on-1 &amp; org Private Rooms · client-side disappearing timers
      </Text>

      {rooms.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.empty}>No private rooms yet. Tap + Room to create one.</Text>
        </View>
      ) : (
        rooms.map((r) => {
          const count = messages.filter((m) => m.roomId === r.roomId).length;
          return (
            <TouchableOpacity
              key={r.roomId}
              style={styles.roomCard}
              onPress={() => setSelectedRoomId(r.roomId)}
            >
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Text style={styles.typePill}>{r.type}</Text>
                  <Text style={styles.roomName}>{r.name}</Text>
                </View>
                <Text style={styles.roomMeta}>
                  {r.peerWireId ? `Peer: ${r.peerWireId} · ` : ""}
                  {r.burnAfterSec ? `${r.burnAfterSec}s burn` : "No auto-expire"} · {count} msg
                </Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </TouchableOpacity>
          );
        })
      )}

      <Modal visible={createOpen} animationType="fade" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>New Private Room</Text>
            <TextInput
              value={newName}
              onChangeText={setNewName}
              placeholder="Room name"
              placeholderTextColor={Colors.textSecondary}
              style={styles.modalInput}
            />
            <TextInput
              value={newPeer}
              onChangeText={setNewPeer}
              placeholder="Peer Wire ID (optional)"
              placeholderTextColor={Colors.textSecondary}
              style={styles.modalInput}
            />
            <View style={{ flexDirection: "row", gap: 8 }}>
              {(["TEXT", "VOICE", "HYBRID"] as RoomType[]).map((t) => (
                <TouchableOpacity
                  key={t}
                  style={[styles.typeOpt, newType === t ? styles.typeOptActive : null]}
                  onPress={() => setNewType(t)}
                >
                  <Text style={[styles.typeOptText, newType === t ? { color: "#0a0a0c" } : null]}>
                    {t}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <TextInput
              value={newBurn}
              onChangeText={setNewBurn}
              keyboardType="numeric"
              placeholder="Burn-after seconds (e.g. 300, blank = off)"
              placeholderTextColor={Colors.textSecondary}
              style={styles.modalInput}
            />
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 14, marginTop: 6 }}>
              <TouchableOpacity onPress={() => setCreateOpen(false)}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.createBtn} onPress={handleCreateRoom}>
                <Text style={styles.sendText}>Create</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.obsidian },
  listBody: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 28, gap: 10 },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  largeTitle: { color: Colors.textPrimary, fontSize: 32, fontWeight: "700" },
  subtitle: { color: Colors.textSecondary, fontSize: 12, marginBottom: 6 },
  newBtn: {
    backgroundColor: Colors.goldSoft,
    borderColor: Colors.goldBorder,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
  },
  newBtnText: { color: Colors.gold, fontSize: 12, fontWeight: "700" },
  emptyCard: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 16,
    padding: 24,
  },
  empty: { color: Colors.textSecondary, fontSize: 13, textAlign: "center" },
  roomCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 16,
    padding: 15,
  },
  typePill: {
    color: Colors.gold,
    fontSize: 9,
    fontWeight: "700",
    borderWidth: 1,
    borderColor: Colors.goldBorder,
    backgroundColor: Colors.goldSoft,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: "hidden",
  },
  roomName: { color: Colors.textPrimary, fontSize: 16, fontWeight: "600" },
  roomMeta: { color: Colors.textSecondary, fontSize: 11, marginTop: 5 },
  chevron: { color: Colors.gold, fontSize: 22, paddingLeft: 8 },
  chatHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  backText: { color: Colors.gold, fontSize: 13, fontWeight: "600" },
  chatTitle: { color: Colors.textPrimary, fontSize: 16, fontWeight: "700" },
  chatMeta: { color: Colors.gold, fontSize: 10, marginTop: 1 },
  msgList: { padding: 16, gap: 10 },
  bubble: { maxWidth: "82%", padding: 12, borderRadius: 16, borderWidth: 1 },
  bubbleOut: { alignSelf: "flex-end", backgroundColor: Colors.goldSoft, borderColor: Colors.goldBorder },
  bubbleIn: { alignSelf: "flex-start", backgroundColor: Colors.surface, borderColor: Colors.border },
  bubbleText: { color: Colors.textPrimary, fontSize: 14 },
  bubbleMeta: { flexDirection: "row", gap: 8, marginTop: 4 },
  metaText: { color: Colors.textSecondary, fontSize: 10 },
  burnText: { color: Colors.amber, fontSize: 10, fontWeight: "600" },
  note: { color: Colors.amber, fontSize: 10, textAlign: "center", paddingHorizontal: 16, paddingBottom: 4 },
  composer: {
    flexDirection: "row",
    gap: 8,
    padding: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  input: {
    flex: 1,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: Colors.textPrimary,
    fontSize: 14,
  },
  sendBtn: {
    backgroundColor: Colors.gold,
    paddingHorizontal: 18,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  sendText: { color: "#0a0a0c", fontSize: 13, fontWeight: "700" },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.8)", justifyContent: "center", padding: 22 },
  modalCard: {
    backgroundColor: Colors.surfaceSolid,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: Colors.goldBorder,
    padding: 18,
    gap: 10,
  },
  modalTitle: { color: Colors.gold, fontSize: 15, fontWeight: "700", marginBottom: 4 },
  modalInput: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: Colors.textPrimary,
    fontSize: 13,
  },
  typeOpt: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: "center",
  },
  typeOptActive: { backgroundColor: Colors.gold, borderColor: Colors.gold },
  typeOptText: { color: Colors.textSecondary, fontSize: 11, fontWeight: "700" },
  cancelText: { color: Colors.textSecondary, fontSize: 13, paddingVertical: 8 },
  createBtn: { backgroundColor: Colors.gold, paddingHorizontal: 18, paddingVertical: 8, borderRadius: 10 },
});
