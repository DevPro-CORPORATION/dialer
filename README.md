# DevPro Dialer

Minimalist classic modern (`#000000` / `#1C1C1E` / `#34C759` / `#007AFF`) cross-platform VoIP dialer built with **Expo + React Native (TypeScript)** featuring real-time Caller ID owner lookup, spam/trust protection, consent-based screen sharing, and built-in release update checks.

## Downloads

| Platform | Download | Notes |
| --- | --- | --- |
| **Android** | [Download Android (`.apk`)](https://github.com/DevPro-CORPORATION/dialer/releases/latest) | Signed release APK + `.sha256` checksum |
| **iOS** | [Download iOS (`.ipa`)](https://github.com/DevPro-CORPORATION/dialer/releases/latest) | Unsigned sideloadable IPA (AltStore / Sideloadly / Xcode) + `.sha256` checksum |
| **Update Manifest** | [`latest.json`](https://github.com/DevPro-CORPORATION/dialer/releases/latest/download/latest.json) | Public manifest queried automatically by the in-app **Check for Updates** card |

### Verify SHA-256 Checksum
```bash
# macOS / Linux
shasum -a 256 -c devpro-dialer-*.sha256
```

## Features

- **Caller ID & Trust Badges** on Incoming Call, Active Call, Recents, and Dialer Lookup:
  - `VERIFIED` (Blue `#007AFF`) — registered owner name + `wire#<number>`
  - `UNKNOWN` (Gray) — unverified number not yet in directory
  - `SPAM / SUSPECTED` (Red `#FF3B30`) — flagged number with live spam report count
- **One-Tap Report Spam / Mark Safe** with offline `AsyncStorage` cache fallback.
- **Consent-Based Remote Session** — explicit user permission prompt before sharing, with a one-tap **Stop Sharing** button.
- **In-App Update Checker** — compares installed version against `latest.json` on **Settings** and provides direct one-tap Android `.apk` / iOS `.ipa` downloads.
- **Invite-Only Registration** — claim a verified `wire#<number>` identity using a one-time invite code and PIN.

## Privacy & Security

- Zero secrets, private keys, or internal admin code live in this public repository.
- Caller ID lookups query only the public read-only directory endpoint.
- All release binaries include SHA-256 checksums published in `latest.json` and `.sha256` sidecar files.

## Development

```bash
npm install
npm run typecheck
npm start
```
