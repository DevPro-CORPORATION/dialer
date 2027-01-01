import AsyncStorage from "@react-native-async-storage/async-storage";
import { getActiveServerBaseUrl } from "./serverConfig";

export type TrustStatus = "VERIFIED" | "UNKNOWN" | "SPAM";

export interface CallerIdResult {
  number: string;
  ownerName: string | null;
  status: TrustStatus;
  spamReports: number;
  safeReports?: number;
  cached?: boolean;
  updatedAt: number;
}

const CACHE_PREFIX = "dialer:cid:";
const RECENT_KEY = "dialer:recents";
const IDENTITY_KEY = "dialer:identity";

export interface RecentEntry {
  id: string;
  number: string;
  direction: "in" | "out" | "missed";
  ts: number;
  callerId?: CallerIdResult;
}

export async function lookupCallerId(rawNumber: string): Promise<CallerIdResult> {
  const number = rawNumber.trim();
  if (!number) {
    return { number: "", ownerName: null, status: "UNKNOWN", spamReports: 0, updatedAt: Date.now() };
  }

  try {
    const resp = await fetch(`${getActiveServerBaseUrl()}/api/caller-id?number=${encodeURIComponent(number)}`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as {
      number: string;
      ownerName: string | null;
      status: TrustStatus;
      spamReports: number;
      safeReports?: number;
    };
    const result: CallerIdResult = {
      number: data.number,
      ownerName: data.ownerName,
      status: data.status,
      spamReports: data.spamReports ?? 0,
      safeReports: data.safeReports ?? 0,
      cached: false,
      updatedAt: Date.now(),
    };
    await AsyncStorage.setItem(`${CACHE_PREFIX}${number}`, JSON.stringify(result));
    return result;
  } catch {
    const cachedRaw = await AsyncStorage.getItem(`${CACHE_PREFIX}${number}`);
    if (cachedRaw) {
      const parsed = JSON.parse(cachedRaw) as CallerIdResult;
      return { ...parsed, cached: true };
    }
    return {
      number,
      ownerName: null,
      status: "UNKNOWN",
      spamReports: 0,
      cached: true,
      updatedAt: Date.now(),
    };
  }
}

export async function reportCaller(
  number: string,
  action: "spam" | "safe",
  reporterId?: string
): Promise<CallerIdResult> {
  const resp = await fetch(`${getActiveServerBaseUrl()}/api/caller-id/report`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ number: number.trim(), action, reporterId }),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Report failed (HTTP ${resp.status})`);
  }
  const updated = (await resp.json()) as Omit<CallerIdResult, "updatedAt">;
  const result: CallerIdResult = { ...updated, cached: false, updatedAt: Date.now() };
  await AsyncStorage.setItem(`${CACHE_PREFIX}${number.trim()}`, JSON.stringify(result));
  return result;
}

export async function registerPublicUser(
  inviteCode: string,
  secretPin: string,
  ed25519PubKey: string
): Promise<string> {
  const resp = await fetch(`${getActiveServerBaseUrl()}/api/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ inviteCode: inviteCode.trim(), secretPin, ed25519PubKey }),
  });
  const data = (await resp.json().catch(() => ({}))) as { identity?: string; error?: string };
  if (!resp.ok || !data.identity) {
    throw new Error(data.error || `Registration failed (HTTP ${resp.status})`);
  }
  await AsyncStorage.setItem(IDENTITY_KEY, data.identity);
  return data.identity;
}

export async function getSavedIdentity(): Promise<string | null> {
  return AsyncStorage.getItem(IDENTITY_KEY);
}

export async function checkWorkerHealth(): Promise<{ ok: boolean; version?: number }> {
  const resp = await fetch(`${getActiveServerBaseUrl()}/health`);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}

export async function getRecents(): Promise<RecentEntry[]> {
  const raw = await AsyncStorage.getItem(RECENT_KEY);
  return raw ? (JSON.parse(raw) as RecentEntry[]) : [];
}

export async function pushRecent(entry: RecentEntry): Promise<RecentEntry[]> {
  const existing = await getRecents();
  const next = [entry, ...existing].slice(0, 50);
  await AsyncStorage.setItem(RECENT_KEY, JSON.stringify(next));
  return next;
}
