# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com) and versions follow [Semantic Versioning](https://semver.org).

## [Unreleased]

## [0.1.1] - 2026-12-25

Improves reporting and the video relay. Use this version or later for a public server.

### Added

- Report the last person from the first page, for nine minutes after you press Stop
- Guides for free hosting on Oracle Cloud, for updating, and for backing up reports and bans

### Changed

- Video uses at most 1.5 Mbit/s each way, to save mobile data
- Reports keep the first 50 and last 150 messages of a chat
- Limits on report floods, and on how much of the relay one visitor can use

### Fixed

- Someone on a banned network can come back to report a chat they were just in
- Relayed calls now connect on hosts behind NAT, such as Oracle Cloud

### Before you update

- Open UDP ports 49160 to 50159.
- If your server only has a private address of its own, set `PRIVATE_IP`.

## [0.1.0] - 2026-12-25

The first version: random one-to-one video chat for Mauritius.

### Added

- Video, voice and text with one stranger at a time, on phones and computers
- Kreol, French and English, with matching by language and interests
- An optional district, from Port Louis to Rodrigues, Agaléga and the diaspora
- An 18+ check by date of birth, which never leaves the device
- Strangers start blurred and muted. An on-device check shows their video if it seems fine
- Report and block, also for the person before, and automatic 24-hour bans
- Mauritian help numbers in the app
- An API for moderators to read reports, ban, and lift bans
- A container image, and a one-command setup with HTTPS and TURN

### Good to know

- Try it with friends, but wait for 0.1.1 before you open it to the public. It improves reporting.
- The age check asks for a date and cannot prove it.
- The video check makes mistakes, does not blur underwear, and has not been tested on real explicit video or on slow phones.
- The Kreol text has not been reviewed by native speakers yet. [You can help](https://github.com/Faryaan-Khan/MoriTV/issues/5).
- Read [what the safety features can and cannot do](https://github.com/Faryaan-Khan/MoriTV/blob/main/docs/SAFETY.md) before you run a public server.

[Unreleased]: https://github.com/Faryaan-Khan/MoriTV/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/Faryaan-Khan/MoriTV/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/Faryaan-Khan/MoriTV/releases/tag/v0.1.0
