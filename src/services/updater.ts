/**
 * In-app update checker for DevPro Dialer (Android APK & iOS IPA).
 * Queries the public GitHub Releases `latest.json` manifest with zero auth.
 */

import { Platform } from "react-native";
import { APP_VERSION } from "../theme";

export const LATEST_MANIFEST_URL =
  "https://github.com/DevPro-CORPORATION/dialer/releases/latest/download/latest.json";

export interface PlatformAsset {
  url: string;
  sha256: string;
}

export interface ReleaseManifest {
  version: string;
  android: PlatformAsset;
  ios: PlatformAsset;
  publishedAt?: string;
  notes?: string;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  androidUrl: string;
  iosUrl: string;
  downloadUrl: string;
  sha256: string;
  notes?: string;
}

export function isNewerVersion(remote: string, current: string): boolean {
  const clean = (v: string) =>
    v
      .replace(/^v/i, "")
      .split("-")[0]!
      .split(".")
      .map((n) => Number.parseInt(n, 10) || 0);
  const r = clean(remote);
  const c = clean(current);
  for (let i = 0; i < Math.max(r.length, c.length); i += 1) {
    const rv = r[i] ?? 0;
    const cv = c[i] ?? 0;
    if (rv > cv) return true;
    if (rv < cv) return false;
  }
  return false;
}

export async function checkForAppUpdate(): Promise<UpdateCheckResult> {
  const resp = await fetch(LATEST_MANIFEST_URL, {
    headers: { Accept: "application/json" },
  });
  if (!resp.ok) {
    throw new Error(`Update check failed (HTTP ${resp.status})`);
  }
  const manifest = (await resp.json()) as ReleaseManifest;
  if (!manifest.version || !manifest.android?.url || !manifest.ios?.url) {
    throw new Error("Invalid latest.json manifest format.");
  }

  const isIos = Platform.OS === "ios";
  return {
    currentVersion: APP_VERSION,
    latestVersion: manifest.version,
    updateAvailable: isNewerVersion(manifest.version, APP_VERSION),
    androidUrl: manifest.android.url,
    iosUrl: manifest.ios.url,
    downloadUrl: isIos ? manifest.ios.url : manifest.android.url,
    sha256: isIos ? manifest.ios.sha256 : manifest.android.sha256,
    notes: manifest.notes,
  };
}
