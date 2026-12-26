# How MoriTV works

```mermaid
sequenceDiagram
  participant A as Browser A
  participant S as Server
  participant B as Browser B
  A->>S: hello, next
  B->>S: hello, next
  S-->>A: matched (you start)
  S-->>B: matched
  A->>S: offer and network candidates
  S->>B: relayed
  B->>S: answer and network candidates
  S->>A: relayed
  A<<->>B: video and sound, directly
  A->>S: text message
  S->>B: relayed
```

One Node.js process serves the web app and a WebSocket at `/ws`. There is no database and there are no accounts.

| Path                                | What it does                                                               |
| ----------------------------------- | -------------------------------------------------------------------------- |
| `shared/protocol.ts`                | Every message between browser and server, and the check for untrusted ones |
| `server/matchmaker.ts`              | Who meets whom. Pure logic, no network                                     |
| `server/hub.ts`                     | Connections, matches, relaying, reports                                    |
| `server/spaces.ts`                  | Group rooms and broadcasts: who is in, chat, reports                       |
| `server/media.ts`                   | Talks to the LiveKit video server                                          |
| `server/moderation.ts`              | Reports and bans, in one JSON file                                         |
| `server/identity.ts`                | Device tokens, client addresses, TURN credentials                          |
| `server/country.ts`                 | The country of an address, from a file, and what others are told           |
| `server/app.ts`                     | HTTP, WebSocket and admin API                                              |
| `web/src/link.ts`                   | The WebSocket: hello, reconnecting, and reports that must arrive           |
| `web/src/session.ts`                | One-to-one calls over WebRTC                                               |
| `web/src/space.ts`, `space-view.ts` | Group rooms and broadcasts, and their screens                              |
| `web/src/guard.ts`, `veil.ts`       | The on-device video check, and the blur it controls                        |
| `web/src/region.ts`, `origin.ts`    | The part of the island from the browser's location, and the flags          |
| `web/src/backdrop.ts`               | The TV that looks for someone, and the blurred still until a call connects |
| `web/src/camera.ts`                 | Picks an actual camera, switches it, and tells when it is black            |
| `web/src/setup.ts`                  | Asks for the camera and microphone, and lets people pick devices           |
| `web/src/motion.ts`                 | Small movements that confirm a press                                       |
| `web/src/main.ts`                   | The interface                                                              |
| `web/src/i18n.ts`                   | All text, in Kreol, French and English                                     |

## Matching

People are paired when they share a language and have not met in the last five minutes. Among those, more shared interests win, then the longest wait. After eight seconds both rules relax, because an island has short queues. A block never relaxes.

## Group rooms and broadcasts

These need a [LiveKit](https://github.com/livekit/livekit) server and are off until `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` are set. If the app should reach LiveKit at another address than browsers do, set `LIVEKIT_API_URL` too. Video goes through LiveKit. Chat, reports and the list of who is in a room stay with MoriTV.

A person joins the room with a free seat that suits them best: a shared language first, then the fullest. If nobody shares their language they join anyway, so that no one waits alone.

LiveKit cannot take back a token, and it renews the tokens of connected people for about ten minutes. So someone who was removed can reconnect. MoriTV keeps its own list instead: every second it removes anyone who is not on it, browsers only play people on it, and in a group room each browser has LiveKit send its video only to people on it. A room is deleted when it ends and its name is never used again. That only helps if LiveKit does not create rooms by itself, so MoriTV refuses to open rooms unless `room.auto_create` is `false`.

| Setting           | Default | What it limits           |
| ----------------- | ------- | ------------------------ |
| `GROUP_SIZE`      | 6       | People in a group room   |
| `MAX_GROUP_ROOMS` | 4       | Group rooms at once      |
| `MAX_BROADCASTS`  | 1       | Broadcasts at once       |
| `MAX_VIEWERS`     | 100     | Viewers of one broadcast |

Bandwidth is the main cost. A full broadcast can send about 125 Mbps, and a full group room about 15 Mbps. One address can hold at most half of the group seats.

## Limits to know about

- **One process.** Matches and rooms live in memory, so you cannot run two copies side by side. A restart ends current chats, and browsers reconnect by themselves.
- **Blocks last until a restart.** Reports and bans are saved to disk.
