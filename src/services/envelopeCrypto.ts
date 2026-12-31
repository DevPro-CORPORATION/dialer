/**
 * Testing-phase dual-envelope E2EE contract for `com.devpro.dialer`.
 *
 * Contract:
 * - Per-message random 32-byte AES-256-GCM content key (CEK) + 12-byte IV.
 * - CEK is wrapped twice via ephemeral X25519 + HKDF-SHA256 + AES-256-GCM:
 *   1) `recipientKeyEnvelope` (recipient device X25519 pubkey)
 *   2) `adminKeyEnvelope` (`VOIP-Admin` X25519 pubkey, pinned via config)
 * - Zero plaintext ever leaves the device.
 */

import { gcm } from "@noble/ciphers/aes.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";

export type DualEnvelopeMediaType = "TEXT" | "FILE" | "VOICEMAIL";

export interface DualKeyEnvelope {
  alg: "X25519-HKDF-SHA256-AES-256-GCM";
  ephemeralPubKeyB64: string;
  ivB64: string;
  wrappedKeyB64: string;
}

export interface DualEnvelopeMessage {
  msgId: string;
  fromDeviceId: string;
  toDeviceId: string;
  type: DualEnvelopeMediaType;
  sentAt: number;
  ivB64: string;
  ciphertextB64: string;
  recipientKeyEnvelope: DualKeyEnvelope;
  adminKeyEnvelope: DualKeyEnvelope;
}

export interface AttachmentPayload {
  fileName: string;
  mimeType: string;
  dataB64: string;
}

const HKDF_INFO = new TextEncoder().encode("voip-dual-envelope-v1");
const HKDF_SALT = new Uint8Array(32);

function randomBytes(length: number): Uint8Array {
  const g = globalThis as unknown as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } };
  if (!g.crypto || typeof g.crypto.getRandomValues !== "function") {
    throw new Error("CSPRNG unavailable (globalThis.crypto.getRandomValues missing).");
  }
  const out = new Uint8Array(length);
  g.crypto.getRandomValues(out);
  return out;
}

export function bytesToB64(bytes: Uint8Array): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const b1 = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    out += chars[b0 >> 2];
    out += chars[((b0 & 3) << 4) | (b1 >> 4)];
    out += i + 1 < bytes.length ? chars[((b1 & 15) << 2) | (b2 >> 6)] : "=";
    out += i + 2 < bytes.length ? chars[b2 & 63] : "=";
  }
  return out;
}

export function b64ToBytes(raw: string): Uint8Array {
  const normalized = raw.trim().replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const lookup = new Int16Array(128).fill(-1);
  for (let i = 0; i < chars.length; i += 1) lookup[chars.charCodeAt(i)] = i;
  const clean = padded.replace(/\s+/g, "");
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = lookup[clean.charCodeAt(i)] ?? -1;
    const c1 = lookup[clean.charCodeAt(i + 1)] ?? -1;
    const c2 = clean[i + 2] === "=" ? -1 : (lookup[clean.charCodeAt(i + 2)] ?? -1);
    const c3 = clean[i + 3] === "=" ? -1 : (lookup[clean.charCodeAt(i + 3)] ?? -1);
    if (c0 < 0 || c1 < 0) throw new Error("Invalid base64 input.");
    out.push((c0 << 2) | (c1 >> 4));
    if (c2 >= 0) out.push(((c1 & 15) << 4) | (c2 >> 2));
    if (c3 >= 0) out.push(((c2 & 3) << 6) | c3);
  }
  return new Uint8Array(out);
}

export function generateX25519Keypair(): { privateKeyB64: string; publicKeyB64: string } {
  const priv = randomBytes(32);
  const pub = x25519.getPublicKey(priv);
  return {
    privateKeyB64: bytesToB64(priv),
    publicKeyB64: bytesToB64(pub),
  };
}

export function wrapKeyX25519(cek: Uint8Array, targetPubKeyB64: string): DualKeyEnvelope {
  const targetPub = b64ToBytes(targetPubKeyB64);
  if (targetPub.length !== 32) {
    throw new Error("Target X25519 public key must be 32 bytes.");
  }
  const ephPriv = randomBytes(32);
  const ephPub = x25519.getPublicKey(ephPriv);
  const shared = x25519.getSharedSecret(ephPriv, targetPub);
  const wrapKey = hkdf(sha256, shared, HKDF_SALT, HKDF_INFO, 32);
  const iv = randomBytes(12);
  const wrapped = gcm(wrapKey, iv).encrypt(cek);
  ephPriv.fill(0);
  shared.fill(0);
  wrapKey.fill(0);
  return {
    alg: "X25519-HKDF-SHA256-AES-256-GCM",
    ephemeralPubKeyB64: bytesToB64(ephPub),
    ivB64: bytesToB64(iv),
    wrappedKeyB64: bytesToB64(wrapped),
  };
}

export function unwrapKeyX25519(envelope: DualKeyEnvelope, privateKeyB64: string): Uint8Array {
  const priv = b64ToBytes(privateKeyB64);
  const ephPub = b64ToBytes(envelope.ephemeralPubKeyB64);
  const iv = b64ToBytes(envelope.ivB64);
  const wrapped = b64ToBytes(envelope.wrappedKeyB64);
  if (priv.length !== 32) throw new Error("X25519 private key must be 32 bytes.");
  if (ephPub.length !== 32) throw new Error("Ephemeral X25519 public key must be 32 bytes.");
  if (iv.length !== 12) throw new Error("Key-wrap IV must be 12 bytes.");
  const shared = x25519.getSharedSecret(priv, ephPub);
  const wrapKey = hkdf(sha256, shared, HKDF_SALT, HKDF_INFO, 32);
  try {
    return gcm(wrapKey, iv).decrypt(wrapped);
  } finally {
    priv.fill(0);
    shared.fill(0);
    wrapKey.fill(0);
  }
}

export function encryptDualEnvelope(params: {
  msgId: string;
  fromDeviceId: string;
  toDeviceId: string;
  type: DualEnvelopeMediaType;
  plaintextBytes: Uint8Array;
  recipientX25519PubB64: string;
  adminX25519PubB64: string;
  sentAt?: number;
}): DualEnvelopeMessage {
  const cek = randomBytes(32);
  const iv = randomBytes(12);
  try {
    const ciphertext = gcm(cek, iv).encrypt(params.plaintextBytes);
    const recipientKeyEnvelope = wrapKeyX25519(cek, params.recipientX25519PubB64);
    const adminKeyEnvelope = wrapKeyX25519(cek, params.adminX25519PubB64);
    return {
      msgId: params.msgId,
      fromDeviceId: params.fromDeviceId,
      toDeviceId: params.toDeviceId,
      type: params.type,
      sentAt: params.sentAt ?? Date.now(),
      ivB64: bytesToB64(iv),
      ciphertextB64: bytesToB64(ciphertext),
      recipientKeyEnvelope,
      adminKeyEnvelope,
    };
  } finally {
    cek.fill(0);
  }
}

export function decryptDualEnvelope(
  msg: DualEnvelopeMessage,
  which: "recipient" | "admin",
  privateKeyB64: string
): Uint8Array {
  const keyEnv = which === "admin" ? msg.adminKeyEnvelope : msg.recipientKeyEnvelope;
  const cek = unwrapKeyX25519(keyEnv, privateKeyB64);
  try {
    const iv = b64ToBytes(msg.ivB64);
    const ct = b64ToBytes(msg.ciphertextB64);
    if (iv.length !== 12) throw new Error("Content IV must be 12 bytes.");
    return gcm(cek, iv).decrypt(ct);
  } finally {
    cek.fill(0);
  }
}
