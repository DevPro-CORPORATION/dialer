/**
 * Dual-envelope E2EE messaging service for `com.devpro.dialer`.
 *
 * Security invariants:
 * - Zero plaintext message content, audio, or files are ever sent to or read from
 *   the Worker. Delivered chat history lives strictly on-device in AsyncStorage.
 * - Uses AES-256-GCM (32-byte CEK, 12-byte IV) + dual X25519 key wrapping
 *   (`recipientKeyEnvelope` + `adminKeyEnvelope`).
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  bytesToB64,
  decryptDualEnvelope,
  encryptDualEnvelope,
  generateX25519Keypair,
  type AttachmentPayload,
  type DualEnvelopeMediaType,
  type DualEnvelopeMessage,
} from "./envelopeCrypto";

const LOCAL_HISTORY_KEY = "dialer:e2ee_messages:v1";
const DEVICE_X25519_KEY = "dialer:x25519_keypair:v1";
const PINNED_ADMIN_PUB_KEY = "dialer:admin_x25519_pub:v1";

export interface LocalMessageRecord {
  msgId: string;
  fromDeviceId: string;
  toDeviceId: string;
  type: DualEnvelopeMediaType;
  sentAt: number;
  direction: "in" | "out";
  text: string | null;
  attachment?: AttachmentPayload | null;
  decryptError?: string | null;
  acked?: boolean;
}

export interface RelayMessage {
  id: string;
  fromId: string;
  toId: string;
  body: string;
  status: string;
  createdAt: number;
}

export async function getOrCreateDeviceX25519Keypair(): Promise<{
  privateKeyB64: string;
  publicKeyB64: string;
}> {
  const raw = await AsyncStorage.getItem(DEVICE_X25519_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { privateKeyB64?: string; publicKeyB64?: string };
      if (parsed.privateKeyB64 && parsed.publicKeyB64) {
        return { privateKeyB64: parsed.privateKeyB64, publicKeyB64: parsed.publicKeyB64 };
      }
    } catch {
      // Regenerate below if corrupted.
    }
  }
  const kp = generateX25519Keypair();
  await AsyncStorage.setItem(DEVICE_X25519_KEY, JSON.stringify(kp));
  return kp;
}

export async function setPinnedAdminX25519PubKey(pubKeyB64: string): Promise<void> {
  await AsyncStorage.setItem(PINNED_ADMIN_PUB_KEY, pubKeyB64.trim());
}

export async function getPinnedAdminX25519PubKey(): Promise<string | null> {
  const saved = await AsyncStorage.getItem(PINNED_ADMIN_PUB_KEY);
  return saved && saved.trim() ? saved.trim() : null;
}

/** Local-only chat history (no server-side history reads). */
export async function getLocalMessages(peerDeviceId?: string): Promise<LocalMessageRecord[]> {
  const raw = await AsyncStorage.getItem(LOCAL_HISTORY_KEY);
  const all = raw ? (JSON.parse(raw) as LocalMessageRecord[]) : [];
  if (!peerDeviceId) return all;
  return all.filter((m) => m.fromDeviceId === peerDeviceId || m.toDeviceId === peerDeviceId);
}

export async function saveLocalMessage(record: LocalMessageRecord): Promise<LocalMessageRecord[]> {
  const existing = await getLocalMessages();
  const deduped = existing.filter((m) => m.msgId !== record.msgId);
  const next = [...deduped, record].sort((a, b) => a.sentAt - b.sentAt).slice(-500);
  await AsyncStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(next));
  return next;
}

export async function clearLocalMessages(): Promise<void> {
  await AsyncStorage.removeItem(LOCAL_HISTORY_KEY);
}

export function buildDualEnvelopeText(params: {
  msgId: string;
  fromDeviceId: string;
  toDeviceId: string;
  text: string;
  recipientX25519PubB64: string;
  adminX25519PubB64: string;
}): DualEnvelopeMessage {
  const plaintextBytes = new TextEncoder().encode(params.text);
  return encryptDualEnvelope({
    msgId: params.msgId,
    fromDeviceId: params.fromDeviceId,
    toDeviceId: params.toDeviceId,
    type: "TEXT",
    plaintextBytes,
    recipientX25519PubB64: params.recipientX25519PubB64,
    adminX25519PubB64: params.adminX25519PubB64,
  });
}

export function buildDualEnvelopeAttachment(params: {
  msgId: string;
  fromDeviceId: string;
  toDeviceId: string;
  type: "FILE" | "VOICEMAIL";
  fileName: string;
  mimeType: string;
  dataBytes: Uint8Array;
  recipientX25519PubB64: string;
  adminX25519PubB64: string;
}): DualEnvelopeMessage {
  const wrapper: AttachmentPayload = {
    fileName: params.fileName,
    mimeType: params.mimeType,
    dataB64: bytesToB64(params.dataBytes),
  };
  const plaintextBytes = new TextEncoder().encode(JSON.stringify(wrapper));
  return encryptDualEnvelope({
    msgId: params.msgId,
    fromDeviceId: params.fromDeviceId,
    toDeviceId: params.toDeviceId,
    type: params.type,
    plaintextBytes,
    recipientX25519PubB64: params.recipientX25519PubB64,
    adminX25519PubB64: params.adminX25519PubB64,
  });
}

export async function decryptAndStoreIncomingEnvelope(
  msg: DualEnvelopeMessage
): Promise<LocalMessageRecord> {
  const kp = await getOrCreateDeviceX25519Keypair();
  try {
    const plainBytes = decryptDualEnvelope(msg, "recipient", kp.privateKeyB64);
    const decoded = new TextDecoder().decode(plainBytes);
    let attachment: AttachmentPayload | null = null;
    if (msg.type === "FILE" || msg.type === "VOICEMAIL") {
      try {
        const parsed = JSON.parse(decoded) as AttachmentPayload;
        if (parsed.fileName && parsed.dataB64) attachment = parsed;
      } catch {
        attachment = null;
      }
    }
    const rec: LocalMessageRecord = {
      msgId: msg.msgId,
      fromDeviceId: msg.fromDeviceId,
      toDeviceId: msg.toDeviceId,
      type: msg.type,
      sentAt: msg.sentAt,
      direction: "in",
      text: attachment ? attachment.fileName : decoded,
      attachment,
      decryptError: null,
      acked: true,
    };
    await saveLocalMessage(rec);
    return rec;
  } catch (err) {
    const rec: LocalMessageRecord = {
      msgId: msg.msgId,
      fromDeviceId: msg.fromDeviceId,
      toDeviceId: msg.toDeviceId,
      type: msg.type,
      sentAt: msg.sentAt,
      direction: "in",
      text: null,
      attachment: null,
      decryptError: err instanceof Error ? err.message : "Decryption failed.",
      acked: false,
    };
    await saveLocalMessage(rec);
    return rec;
  }
}
