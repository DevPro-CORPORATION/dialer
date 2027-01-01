/**
 * Dynamic server deployment switcher (DevPro Cloud vs. Self-Hosted Private Server).
 * Persists selection locally and validates endpoints strictly via `GET /api/server/info`.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import { API_BASE } from "../theme";

export const DEFAULT_CLOUD_URL = API_BASE;
const SERVER_URL_KEY = "dialer:serverUrl:v1";
const SERVER_INFO_KEY = "dialer:serverInfo:v1";

export interface ServerInfo {
  serverName: string;
  mode: "cloud" | "self-hosted";
  version: string;
  features: string[];
}

let cachedUrl: string = DEFAULT_CLOUD_URL;

export function normalizeServerUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

export function getActiveServerBaseUrl(): string {
  return cachedUrl;
}

export function getActiveServerWsUrl(): string {
  return (
    cachedUrl.replace(/^https:\/\//i, "wss://").replace(/^http:\/\//i, "ws://") + "/ws"
  );
}

export async function loadSavedServerConfig(): Promise<{
  url: string;
  info: ServerInfo | null;
}> {
  try {
    const [rawUrl, rawInfo] = await Promise.all([
      AsyncStorage.getItem(SERVER_URL_KEY),
      AsyncStorage.getItem(SERVER_INFO_KEY),
    ]);
    const url = rawUrl && rawUrl.trim() ? normalizeServerUrl(rawUrl) : DEFAULT_CLOUD_URL;
    cachedUrl = url;
    const info = rawInfo ? (JSON.parse(rawInfo) as ServerInfo) : null;
    return { url, info };
  } catch {
    cachedUrl = DEFAULT_CLOUD_URL;
    return { url: DEFAULT_CLOUD_URL, info: null };
  }
}

export async function verifyServerInfo(rawUrl: string): Promise<ServerInfo> {
  const clean = normalizeServerUrl(rawUrl);
  if (!/^https?:\/\//i.test(clean)) {
    throw new Error("Server URL must start with https:// or http://");
  }
  const resp = await fetch(`${clean}/api/server/info`, {
    headers: { Accept: "application/json" },
  });
  if (!resp.ok) {
    throw new Error(`Could not verify server (HTTP ${resp.status})`);
  }
  const data = (await resp.json()) as Partial<ServerInfo>;
  if (!data.serverName || (data.mode !== "cloud" && data.mode !== "self-hosted")) {
    throw new Error("Invalid /api/server/info response.");
  }
  return {
    serverName: data.serverName,
    mode: data.mode,
    version: data.version ?? "unknown",
    features: Array.isArray(data.features) ? data.features : [],
  };
}

export async function switchActiveServer(rawUrl: string): Promise<{
  url: string;
  info: ServerInfo;
}> {
  const clean = normalizeServerUrl(rawUrl);
  const info = await verifyServerInfo(clean);
  cachedUrl = clean;
  await AsyncStorage.setItem(SERVER_URL_KEY, clean);
  await AsyncStorage.setItem(SERVER_INFO_KEY, JSON.stringify(info));
  return { url: clean, info };
}
