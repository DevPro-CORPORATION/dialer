/**
 * Local persistent Phone store for DevPro Dialer (Favorites, Contacts, Blocked,
 * Voicemail, Layout Mode, Dual SIM preference, and T9 predictive search).
 * Contains zero hardcoded demo/mock contacts or call records.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";

export type LayoutMode = "classic" | "unified";
export type SimLine = "P" | "S";
export type FavoriteAction = "call" | "message" | "video" | "mail";

export interface FavoriteItem {
  id: string;
  name: string;
  number: string;
  action: FavoriteAction;
  createdAt: number;
}

export interface ContactItem {
  id: string;
  name: string;
  number: string;
  email?: string;
  group?: string;
  isMyCard?: boolean;
  createdAt: number;
}

export interface VoicemailItem {
  id: string;
  from: string;
  number: string;
  durationSec: number;
  transcript: string;
  ts: number;
  listened: boolean;
}

const KEYS = {
  favorites: "phone:favorites",
  contacts: "phone:contacts",
  blocked: "phone:blocked",
  voicemails: "phone:voicemails",
  layout: "phone:layoutMode",
  sim: "phone:defaultSim",
} as const;

const T9_MAP: Record<string, string> = {
  a: "2", b: "2", c: "2",
  d: "3", e: "3", f: "3",
  g: "4", h: "4", i: "4",
  j: "5", k: "5", l: "5",
  m: "6", n: "6", o: "6",
  p: "7", q: "7", r: "7", s: "7",
  t: "8", u: "8", v: "8",
  w: "9", x: "9", y: "9", z: "9",
};

export function nameToT9(name: string): string {
  return name
    .toLowerCase()
    .split("")
    .map((ch) => T9_MAP[ch] ?? (/[0-9]/.test(ch) ? ch : ""))
    .join("");
}

export function matchT9(query: string, contacts: ContactItem[]): ContactItem[] {
  const digits = query.replace(/[^0-9]/g, "");
  if (!digits) return [];
  return contacts.filter((c) => {
    const cleanNum = c.number.replace(/[^0-9]/g, "");
    return cleanNum.includes(digits) || nameToT9(c.name).includes(digits);
  });
}

export async function loadPhoneState() {
  const [favRaw, conRaw, blkRaw, vmRaw, layRaw, simRaw] = await Promise.all([
    AsyncStorage.getItem(KEYS.favorites),
    AsyncStorage.getItem(KEYS.contacts),
    AsyncStorage.getItem(KEYS.blocked),
    AsyncStorage.getItem(KEYS.voicemails),
    AsyncStorage.getItem(KEYS.layout),
    AsyncStorage.getItem(KEYS.sim),
  ]);
  return {
    favorites: favRaw ? (JSON.parse(favRaw) as FavoriteItem[]) : [],
    contacts: conRaw ? (JSON.parse(conRaw) as ContactItem[]) : [],
    blocked: blkRaw ? (JSON.parse(blkRaw) as string[]) : [],
    voicemails: vmRaw ? (JSON.parse(vmRaw) as VoicemailItem[]) : [],
    layoutMode: (layRaw === "unified" ? "unified" : "classic") as LayoutMode,
    defaultSim: (simRaw === "S" ? "S" : "P") as SimLine,
  };
}

export async function saveFavorites(list: FavoriteItem[]) {
  await AsyncStorage.setItem(KEYS.favorites, JSON.stringify(list));
}
export async function saveContacts(list: ContactItem[]) {
  await AsyncStorage.setItem(KEYS.contacts, JSON.stringify(list));
}
export async function saveBlocked(list: string[]) {
  await AsyncStorage.setItem(KEYS.blocked, JSON.stringify(list));
}
export async function saveVoicemails(list: VoicemailItem[]) {
  await AsyncStorage.setItem(KEYS.voicemails, JSON.stringify(list));
}
export async function saveLayoutMode(mode: LayoutMode) {
  await AsyncStorage.setItem(KEYS.layout, mode);
}
export async function saveDefaultSim(sim: SimLine) {
  await AsyncStorage.setItem(KEYS.sim, sim);
}

export function formatRelativeTime(ts: number, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString();
}

export function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
