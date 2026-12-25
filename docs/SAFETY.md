# Safety and privacy

Omegle closed in 2023 after years of abuse, including of children. Anyone running MoriTV takes on the same responsibility. This page says what the software does, and what it cannot do.

## What it does

| Risk             | What MoriTV does                                                                                                                                                                    |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Children         | Asks for a date of birth and remembers a failed answer. "Seems to be under 18" is the first reason to report.                                                                       |
| Explicit video   | Every stranger starts blurred and muted. The viewer's own browser checks the video, shows it if it seems fine, and blurs it again if it turns explicit or can no longer be checked. |
| Harassment       | Report and block are always on screen, and work for about nine minutes after someone leaves.                                                                                        |
| Repeat offenders | Three people reporting someone within a day ban their browser for 24 hours, and stop new browsers from their address for one hour.                                                  |
| Bots and floods  | Limits on connections and reports per address, and on messages and skips per connection.                                                                                            |
| Being found      | The server gives out no names or accounts. A district is shown only if you choose one.                                                                                              |

## What it cannot do

- **The age check is a question, not proof.** Someone under 18 can lie, or clear their browser and try again. If your country asks for real age verification, you have to add it.
- **The video check makes mistakes,** in both directions. It does not blur underwear. It has not been tested on real explicit video or on slow phones. Someone can turn it off in their own browser, and it tells the server nothing.
- **A banned person can return** from a new address with a cleared browser, or with an old browser token they saved.
- **Many victims on one mobile network** count as two people at most, because one person can also open many browsers. Such a case shows as a high `reportsAgainst` number and needs a person to decide.
- **A flood of fake reports** can push out real ones from the same day, but only those where both people share the flooder's address. The server logs a warning when that starts.
- **Other people can record you** with another program or phone.
- **Without a TURN server, video goes directly between two browsers,** so a technical person can learn the other's IP address. The [Docker Compose setup](DEPLOY.md) relays every call to stop this. Elsewhere, set `RELAY_ONLY=true` with a TURN server.

## What is kept

| Data            | Where                                                                                                                                                                                        | How long                                    |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Video and sound | Never reaches the MoriTV server. A TURN server relays it encrypted.                                                                                                                          | Not kept                                    |
| Date of birth   | Never sent. A failed check keeps the date the person turns 18, in their browser.                                                                                                             | Until then                                  |
| Messages        | Server memory, the first 50 and last 150 of a chat                                                                                                                                           | Ten minutes after the chat, unless reported |
| Reports         | `moderation.json`: reason, note, those messages (left out when one address sends very many reports about another), and for each person a random device id and a keyed hash of the IP address | 90 days                                     |

Your web server or hosting company may keep its own logs.

## If you run a public server

1. Set `ADMIN_TOKEN` and read reports every day. [How to](DEPLOY.md#moderation).
2. Report child abuse to the police. In Mauritius: 999 or 112, the Child Development Unit on 113, and Cyber@86999 on 86999.
3. Check your duties under the Data Protection Act 2017 and the Cybersecurity and Cybercrime Act 2021 with someone qualified. This page is not legal advice.
