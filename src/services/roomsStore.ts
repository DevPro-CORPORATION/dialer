/**
 * Local-only Private Rooms & Disappearing Messages store.
 * Zero plaintext message bodies are ever persisted on Cloudflare D1 or SQLite;
 * `burnAfterSec` auto-expiry runs locally on-device.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";

const ROOMS_KEY = "dialer:private_rooms:v1";
const ROOM_MSGS_KEY = "dialer:room_messages:v1";

export type RoomType = "TEXT" | "VOICE" | "HYBRID";

export interface LocalPrivateRoom {
  roomId: string;
  name: string;
  type: RoomType;
  visibility: "invite_only" | "role_locked";
  burnAfterSec: number | null;
  peerWireId?: string;
  createdAt: number;
}

export interface LocalRoomMessage {
  msgId: string;
  roomId: string;
  sender: string;
  direction: "in" | "out";
  text: string;
  sentAt: number;
  expiresAt: number | null;
  encrypted: boolean;
}

export function pruneExpiredMessages(
  messages: LocalRoomMessage[],
  nowMs = Date.now()
): LocalRoomMessage[] {
  return messages.filter((m) => m.expiresAt === null || m.expiresAt > nowMs);
}

export function formatRemainingBurn(expiresAt: number | null, nowMs = Date.now()): string | null {
  if (expiresAt === null) return null;
  const sec = Math.max(0, Math.ceil((expiresAt - nowMs) / 1000));
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ${sec % 60}s`;
  return `${Math.floor(sec / 3600)}h`;
}

export async function loadRooms(): Promise<LocalPrivateRoom[]> {
  try {
    const raw = await AsyncStorage.getItem(ROOMS_KEY);
    return raw ? (JSON.parse(raw) as LocalPrivateRoom[]) : [];
  } catch {
    return [];
  }
}

export async function saveRooms(rooms: LocalPrivateRoom[]): Promise<void> {
  await AsyncStorage.setItem(ROOMS_KEY, JSON.stringify(rooms));
}

export async function loadRoomMessages(): Promise<LocalRoomMessage[]> {
  try {
    const raw = await AsyncStorage.getItem(ROOM_MSGS_KEY);
    const parsed = raw ? (JSON.parse(raw) as LocalRoomMessage[]) : [];
    const alive = pruneExpiredMessages(parsed);
    if (alive.length !== parsed.length) {
      await AsyncStorage.setItem(ROOM_MSGS_KEY, JSON.stringify(alive));
    }
    return alive;
  } catch {
    return [];
  }
}

export async function saveRoomMessages(messages: LocalRoomMessage[]): Promise<void> {
  const alive = pruneExpiredMessages(messages);
  await AsyncStorage.setItem(ROOM_MSGS_KEY, JSON.stringify(alive.slice(-500)));
}
