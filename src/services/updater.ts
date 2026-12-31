/**
 * In-app update checker and native APK installer for DevPro Dialer (Android APK & iOS IPA).
 * Queries the public GitHub Releases `latest.json` manifest with zero auth.
 * On Android, downloads the APK to app cache with live progress and launches the
 * native package installer intent via FileProvider content URI (`REQUEST_INSTALL_PACKAGES`).
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system";
import * as IntentLauncher from "expo-intent-launcher";
import { Linking, Platform } from "react-native";
import { nativeAgent } from "./nativeAgent";
import { API_BASE, APP_BUILD, APP_RELEASE_TAG, APP_VERSION } from "../theme";

export const LATEST_MANIFEST_URL =
  "https://github.com/DevPro-CORPORATION/dialer/releases/latest/download/latest.json";
export const WORKER_UPDATES_CHECK_URL = `${API_BASE}/api/updates/check`;

const LAST_GOOD_KEY = "dialer:lastKnownGoodVersion";
const PENDING_UPDATE_KEY = "dialer:pendingUpdate";

const FLAG_GRANT_READ_URI_PERMISSION = 1;
const FLAG_ACTIVITY_NEW_TASK = 268435456;

export interface PlatformAsset {
  url: string;
  sha256: string;
}

export interface ReleaseManifest {
  version: string;
  buildNumber?: number;
  releaseTag?: string;
  android: PlatformAsset;
  ios: PlatformAsset;
  publishedAt?: string;
  notes?: string;
}

export interface UpdateCheckResult {
  currentVersion: string;
  installedBuild: number;
  latestVersion: string;
  remoteBuild: number;
  releaseTag: string;
  updateAvailable: boolean;
  androidUrl: string;
  iosUrl: string;
  downloadUrl: string;
  sha256: string;
  notes?: string;
}

const RELEASE_TAG_RE = /^v?(\d+\.\d+\.\d+)(?:-(\d+)(?:-([A-Z]{3})([A-Za-z0-9]{1,6}))?)?$/i;

export function parseReleaseTag(raw: string): {
  semver: string;
  buildNumber: number;
  code: string | null;
  suffix: string | null;
} {
  const m = raw.trim().match(RELEASE_TAG_RE);
  if (!m) {
    return { semver: raw.replace(/^v/i, "").split("-")[0] || "0.0.0", buildNumber: 0, code: null, suffix: null };
  }
  return {
    semver: m[1]!,
    buildNumber: m[2] ? Number.parseInt(m[2], 10) || 0 : 0,
    code: m[3] ? m[3].toUpperCase() : null,
    suffix: m[4] ? m[4].toUpperCase() : null,
  };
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

export function isBuildNewer(
  remoteBuild: number,
  remoteVersion: string,
  installedBuild: number,
  installedVersion: string
): boolean {
  if (remoteBuild > 0 || installedBuild > 0) {
    return remoteBuild > installedBuild;
  }
  return isNewerVersion(remoteVersion, installedVersion);
}

export async function checkForAppUpdate(): Promise<UpdateCheckResult> {
  // Primary: Worker D1 manifest API (compares integer remoteBuild > installedBuild).
  const arch = Platform.OS === "ios" ? "arm64" : "universal";
  const installedBuild = APP_BUILD;
  try {
    const wr = await fetch(
      `${WORKER_UPDATES_CHECK_URL}?app=dialer&version=${encodeURIComponent(APP_RELEASE_TAG)}&installedBuild=${installedBuild}&arch=${arch}`,
      { headers: { Accept: "application/json" } }
    );
    if (wr.ok && wr.status === 200) {
      const wj = (await wr.json()) as {
        updateAvailable?: boolean;
        version?: string;
        releaseTag?: string;
        buildNumber?: number;
        url?: string;
        sha256?: string;
        notes?: string;
        fallbackUrl?: string;
      };
      if (wj.version && (wj.url || wj.fallbackUrl)) {
        const dl = wj.url ?? wj.fallbackUrl!;
        const tag = wj.releaseTag ?? wj.version;
        const remoteBuild =
          typeof wj.buildNumber === "number" && wj.buildNumber > 0
            ? wj.buildNumber
            : parseReleaseTag(tag).buildNumber;
        return {
          currentVersion: APP_VERSION,
          installedBuild,
          latestVersion: wj.version,
          remoteBuild,
          releaseTag: tag,
          updateAvailable: isBuildNewer(remoteBuild, wj.version, installedBuild, APP_VERSION),
          androidUrl: dl,
          iosUrl: dl,
          downloadUrl: dl,
          sha256: wj.sha256 ?? "",
          notes: wj.notes,
        };
      }
    }
  } catch {
    // Fall through to GitHub Releases public manifest cleanly.
  }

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

  await AsyncStorage.setItem(LAST_GOOD_KEY, APP_RELEASE_TAG);
  const isIos = Platform.OS === "ios";
  const tag = manifest.releaseTag ?? manifest.version;
  const remoteBuild =
    typeof manifest.buildNumber === "number" && manifest.buildNumber > 0
      ? manifest.buildNumber
      : parseReleaseTag(tag).buildNumber;
  return {
    currentVersion: APP_VERSION,
    installedBuild,
    latestVersion: manifest.version,
    remoteBuild,
    releaseTag: tag,
    updateAvailable: isBuildNewer(remoteBuild, manifest.version, installedBuild, APP_VERSION),
    androidUrl: manifest.android.url,
    iosUrl: manifest.ios.url,
    downloadUrl: isIos ? manifest.ios.url : manifest.android.url,
    sha256: isIos ? manifest.ios.sha256 : manifest.android.sha256,
    notes: manifest.notes,
  };
}

/**
 * Downloads the APK to app cache with progress reporting and invokes the
 * native Android package installer (`application/vnd.android.package-archive`).
 * On iOS, opens the IPA download URL directly.
 */
export async function downloadAndInstallUpdate(
  update: UpdateCheckResult,
  onProgress?: (pct: number) => void
): Promise<string> {
  if (Platform.OS !== "android") {
    await Linking.openURL(update.downloadUrl);
    return "Opened iOS IPA download link in browser.";
  }

  const baseDir = FileSystem.cacheDirectory;
  if (!baseDir) {
    throw new Error("Cache directory unavailable on this device.");
  }
  const targetUri = `${baseDir}devpro-dialer-${update.latestVersion}.apk`;

  // Remove any stale partial APK before downloading fresh copy.
  const existing = await FileSystem.getInfoAsync(targetUri);
  if (existing.exists) {
    await FileSystem.deleteAsync(targetUri, { idempotent: true });
  }

  const resumable = FileSystem.createDownloadResumable(
    update.downloadUrl,
    targetUri,
    {},
    (progress) => {
      if (progress.totalBytesExpectedToWrite > 0 && onProgress) {
        const pct = Math.min(
          100,
          Math.round(
            (progress.totalBytesWritten / progress.totalBytesExpectedToWrite) * 100
          )
        );
        onProgress(pct);
      }
    }
  );

  const result = await resumable.downloadAsync();
  if (!result || result.status !== 200) {
    throw new Error(
      `APK download failed (HTTP ${result?.status ?? "unknown"}). Use Manual Download fallback below.`
    );
  }
  const info = await FileSystem.getInfoAsync(result.uri);
  if (!info.exists || (typeof info.size === "number" && info.size < 100_000)) {
    throw new Error("Downloaded APK is empty or truncated. Keeping current version active.");
  }
  await AsyncStorage.setItem(
    PENDING_UPDATE_KEY,
    JSON.stringify({ version: update.latestVersion, sha256: update.sha256, ts: Date.now() })
  );
  onProgress?.(100);

  // Prefer Android PackageInstaller session API so updates avoid re-triggering Restricted Settings.
  if (nativeAgent.available) {
    try {
      await nativeAgent.installApkSession(result.uri);
      return `PackageInstaller session started for v${update.latestVersion}.`;
    } catch {
      // Fallback cleanly to VIEW intent below if session fails.
    }
  }

  const contentUri = await FileSystem.getContentUriAsync(result.uri);
  await IntentLauncher.startActivityAsync("android.intent.action.VIEW", {
    data: contentUri,
    flags: FLAG_GRANT_READ_URI_PERMISSION | FLAG_ACTIVITY_NEW_TASK,
    type: "application/vnd.android.package-archive",
  });

  return `Installer opened for v${update.latestVersion}.`;
}

export async function openManualDownload(update: UpdateCheckResult): Promise<void> {
  await Linking.openURL(update.downloadUrl);
}
