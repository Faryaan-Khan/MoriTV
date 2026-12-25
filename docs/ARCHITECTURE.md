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

| Path                          | What it does                                                               |
| ----------------------------- | -------------------------------------------------------------------------- |
| `shared/protocol.ts`          | Every message between browser and server, and the check for untrusted ones |
| `server/matchmaker.ts`        | Who meets whom. Pure logic, no network                                     |
| `server/hub.ts`               | Connections, matches, relaying, reports                                    |
| `server/moderation.ts`        | Reports and bans, in one JSON file                                         |
| `server/identity.ts`          | Device tokens, client addresses, TURN credentials                          |
| `server/app.ts`               | HTTP, WebSocket and admin API                                              |
| `web/src/session.ts`          | The browser's side: WebSocket and WebRTC                                   |
| `web/src/guard.ts`, `veil.ts` | The on-device video check, and the blur it controls                        |
| `web/src/main.ts`             | The interface                                                              |
| `web/src/i18n.ts`             | All text, in Kreol, French and English                                     |

## Matching

People are paired when they share a language and have not met in the last five minutes. Among those, more shared interests win, then the longest wait. After eight seconds both rules relax, because an island has short queues. A block never relaxes.

## Limits to know about

- **One process.** Matches live in memory, so you cannot run two copies side by side. A restart ends current chats, and browsers reconnect by themselves.
- **Blocks last until a restart.** Reports and bans are saved to disk.
