# DevPro Dialer

Minimalist dark-and-gold (`#0A0A0A` / `#D4AF37`) cross-platform VoIP dialer built with **Expo + React Native (TypeScript)** featuring real-time Caller ID owner lookup and community spam/trust protection.

## Features

- **Caller ID & Trust Badges** on Incoming Call, Active Call, Recents, and Dialer Lookup:
  - `VERIFIED` (Gold `#D4AF37`) — displays registered owner name + `wire#<number>`
  - `UNKNOWN` (Gray) — unverified number not yet in directory
  - `SPAM / SUSPECTED` (Muted red) — flagged number with live spam report count
- **One-Tap Report Spam / Mark Safe** directly from Active Call, Incoming Call, and Recents.
- **Offline Cache Fallback** using `AsyncStorage` so recent trust badges remain available offline.
- **Invite-Only Registration** — claim a verified `wire#<number>` identity using a one-time invite code and PIN.

## Privacy & Security

- This repository is intentionally minimal and contains **zero secrets, private keys, or internal admin code**.
- Caller ID lookups query only the public read-only directory endpoint.
- Prebuilt binaries published on [GitHub Releases](https://github.com/DevPro-CORPORATION/dialer/releases) are signed and checksum-verifiable.

## Development

```bash
npm install
npm run typecheck
npm start
```
