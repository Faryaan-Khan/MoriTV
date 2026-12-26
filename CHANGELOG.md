# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com) and versions follow [Semantic Versioning](https://semver.org).

## [Unreleased]

## [0.6.0] - 2026-12-26

### Added

- A setup on MoriTV's own page to allow the camera and microphone, and to pick the camera, the microphone and where the sound plays. The picks are remembered
- The switch camera button turns a phone's camera around. With only one camera it is grey

### Changed

- Nobody can mute or turn off the camera in a one-to-one call. Stop ends the call and cuts both
- Calls start with the camera that faces you

### Fixed

- In groups and broadcasts, turning the camera off while it was being switched left the last picture frozen for everyone else

## [0.5.2] - 2026-12-26

### Added

- A button on your own video to switch camera, if you have more than one
- A message on your own video when the camera shows only black

### Fixed

- In groups, a microphone or camera that was off came back on in the next group, while its button still said off
- Your own video was black if the browser offered another app's virtual camera first. MoriTV now always takes an actual camera if there is one

### Good to know

- If you run group rooms, update now, because of the microphone and camera fix above. One-to-one calls were not affected.

## [0.5.1] - 2026-12-26

### Added

- Your age shows under the date of birth, so a wrong year is easy to spot

### Fixed

- Picking a day in the last few years, such as today, no longer blocks you. MoriTV asks you to check the year
- Someone blocked earlier is told that the browser remembers a date, instead of seeing the correct date refused without a reason

## [0.5.0] - 2026-12-26

### Changed

- While you wait, the MoriTV television looks around for someone, instead of TV snow
- Interests are folded away on the front page, so the form is shorter
- The Start button says what it is doing while the camera and the location are being found
- Dialogs open from the button you pressed, and buttons answer a press at once
- Bigger buttons on touch screens, fewer boxes, and plainer sentences in all three languages

### Fixed

- The blurred still was black when the other person's camera had only just started
- The rules opened scrolled to the bottom

## [0.4.0] - 2026-12-26

### Added

- The flag of the country each person connects from. In Mauritius it comes with their part of the island, such as "North" or "Centre", if they let the browser share their location. The exact position never leaves their device
- A blurred still of the other person while the call connects

### Changed

- You are on the left and the other person is on the right, near the middle of the screen
- Stop hangs up and waits on the call screen. Press Start to go on, or Leave for the front page
- The microphone and camera buttons are icons
- A plainer look for the whole app, and the full logo on the front page
- The district picker is gone, because the area now comes from the real location

### Good to know

- The first time, the browser asks for the location as well as the camera. Chat works without it.
- The country comes from the free DB-IP list. It can be wrong, and a VPN changes it.

## [0.3.0] - 2026-12-25

### Added

- MoriTV can run free on Render, to try it with friends. [Read the guide](https://github.com/Faryaan-Khan/MoriTV/blob/main/docs/RENDER.md) for what it cannot do
- Relays that give one fixed login work through `TURN_USERNAME` and `TURN_PASSWORD`

### Fixed

- The privacy text explains who can see your IP address when a relay carries the video

### Good to know

- On Render's free plan, reports and bans are lost whenever the site sleeps or restarts, so do not open it to strangers.

## [0.2.1] - 2026-12-25

### Fixed

- The video check blurs far fewer ordinary people: about 8% of 2,100 test photos of adults instead of 15%, and women no longer twice as often as men

### Changed

- The label on a blurred video is neutral, because the check is often wrong
- The first visit downloads about 2 MB more for the check, which takes about 5 seconds longer on a slow connection
- New screenshots in the README

### Good to know

- Neither the old nor the new model has been tested on real explicit video.

## [0.2.0] - 2026-12-25

Group rooms and live broadcasts.

### Added

- Group rooms: up to six people on video, with text chat and "Next group"
- Live broadcasts: go live with a title, or pick someone to watch. Viewers need no camera
- Reporting and blocking one named person in rooms and broadcasts, also after leaving
- An optional LiveKit video server in the Docker Compose setup

### Changed

- The container runs on Node 26

### Before you update

- One-to-one chat works as before. Rooms and broadcasts need a LiveKit server and are off without one.
- To turn them on, set `COMPOSE_PROFILES=rooms` and `LIVEKIT_API_SECRET`, and open TCP port 7881 and UDP port 7882. They use much more bandwidth: [read this first](https://github.com/Faryaan-Khan/MoriTV/blob/main/docs/DEPLOY.md#group-rooms-and-live-broadcasts).
- The proxy settings are now in `Caddyfile`, so update that file along with `compose.yaml`.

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

[Unreleased]: https://github.com/Faryaan-Khan/MoriTV/compare/v0.6.0...HEAD
[0.6.0]: https://github.com/Faryaan-Khan/MoriTV/compare/v0.5.2...v0.6.0
[0.5.2]: https://github.com/Faryaan-Khan/MoriTV/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/Faryaan-Khan/MoriTV/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/Faryaan-Khan/MoriTV/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/Faryaan-Khan/MoriTV/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/Faryaan-Khan/MoriTV/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/Faryaan-Khan/MoriTV/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/Faryaan-Khan/MoriTV/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/Faryaan-Khan/MoriTV/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/Faryaan-Khan/MoriTV/releases/tag/v0.1.0
