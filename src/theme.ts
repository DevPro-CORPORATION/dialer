export const Colors = {
  obsidian: "#0a0a0c",
  surface: "rgba(255, 255, 255, 0.04)",
  surfaceSolid: "#121218",
  elevated: "rgba(255, 255, 255, 0.075)",
  border: "rgba(255, 255, 255, 0.08)",
  gold: "#d4af37",
  goldBright: "#e5c354",
  goldSoft: "rgba(212, 175, 55, 0.14)",
  goldBorder: "rgba(212, 175, 55, 0.42)",
  // Aliased to gold for legacy component harmony without jarring blue mismatches.
  blue: "#d4af37",
  blueMuted: "#8f7524",
  green: "#30d158",
  amber: "#ffb340",
  red: "#ff453a",
  redBg: "rgba(255, 69, 58, 0.14)",
  textPrimary: "#f4f4f6",
  textSecondary: "#8a8a96",
  unknownBg: "rgba(255, 255, 255, 0.04)",
} as const;

export const API_BASE = "https://voip-cluster-hub.som-ceo-0704.workers.dev";
export const APP_VERSION = "1.0.17";
export const APP_BUILD = 20;
export const APP_RELEASE_TAG = "1.0.17-20-UIX60";
