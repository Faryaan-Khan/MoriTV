# Safety and privacy

Omegle closed in 2023 after years of abuse, including of children. Anyone running MoriTV takes on the same responsibility. This page says what the software does, and what it cannot do.

## What it does

| Risk             | What MoriTV does                                                                                                                                                                                                       |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Children         | Asks for a date of birth and remembers one under 18. Only a face check in the browser undoes that. "Seems to be under 18" is the first reason to report.                                                               |
| Explicit video   | Every stranger starts blurred and muted. The viewer's own browser checks the video, shows it if it seems fine, and blurs it again if it turns explicit or can no longer be checked.                                    |
| Harassment       | Report and block are always on screen, and work for about nine minutes after someone leaves.                                                                                                                           |
| Repeat offenders | Three people reporting someone within a day ban their browser for 24 hours, and stop new browsers from their address for one hour.                                                                                     |
| Bots and floods  | Limits on connections and reports per address, and on messages and skips per connection.                                                                                                                               |
| Being found      | The server gives out no names or accounts. Other people see the flag of the country you connect from. In Mauritius they also see your part of the island, such as "North", if you let the browser share your location. |

Group rooms and broadcasts have the same rules, and a few of their own:

- You report or block one named person, also after either of you has left. A report holds only what the two of you wrote.
- People who block each other stop seeing, hearing and reading each other at once, and are not put in the same room again.
- Viewers cannot send video or sound. A broadcaster can remove a viewer, and a ban ends a broadcast at once.
- Nobody in a room or broadcast can learn your IP address.

## What it cannot do

- **The age check is a question, not proof.** Someone under 18 can lie, or clear their browser and try again. If your country asks for real age verification, you have to add it.
- **The face check is a guess.** It runs on the device, for people blocked by their date of birth, and accepts a face that looks 25 or older. On photos of known age it let through about 1 in 20 people aged 13 to 17 (1 in 12 aged 16 or 17), and about 1 in 6 Black teenagers in a small sample. It turned away almost half of people aged 25 or 26. The model may have learned from some of these photos, so expect worse. A photo or video of an adult also passes, and someone technical can delete the block instead.
- **The video check makes mistakes,** in both directions. In our test on 2,100 photos of ordinary adults it still flagged about 1 in 12, so a blur says nothing about the person. It does not blur underwear. It has not been tested on real explicit video or on slow phones. Someone can turn it off in their own browser, and it tells the server nothing.
- **A banned person can return** from a new address with a cleared browser, or with an old browser token they saved.
- **Many victims on one mobile network** count as two people at most, because one person can also open many browsers. Such a case shows as a high `reportsAgainst` number and needs a person to decide.
- **A flood of fake reports** can push out real ones from the same day, but only those where both people share the flooder's address. The server logs a warning when that starts.
- **Someone removed from a broadcast can sneak back** with a modified browser, for about ten minutes. We remove them every second, but in our test one who kept reconnecting still saw more than half of the video. In a group room nobody's video is sent to them, and nobody is shown theirs.
- **One person can hold a broadcast slot** for as long as they like. By default only one broadcast runs at a time, so nobody else can go live until they stop or are banned.
- **The flag and the area can be wrong.** The flag comes from the IP address, so a VPN changes it. The area comes from the browser, and someone with a modified browser can send another one from the list. Neither is proof of where anybody is.
- **Other people can record you** with another program or phone.
- **Without a TURN server, video goes directly between two browsers,** so a technical person can learn the other's IP address. The [Docker Compose setup](DEPLOY.md) relays every call to stop this. Elsewhere, set `RELAY_ONLY=true` with a TURN server.

## What is kept

| Data                                | Where                                                                                                                                                                                                             | How long                                                |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| One-to-one video and sound          | Never reaches the MoriTV server. A TURN server relays it encrypted.                                                                                                                                               | Not kept                                                |
| Group and broadcast video and sound | Passes through the LiveKit server, which could see it. Nothing is recorded.                                                                                                                                       | Not kept                                                |
| Location                            | The browser turns your position into one of ten areas, and sends only that. The server looks up the country of your IP address in a file of its own and asks no other service. Both are shown to people you meet. | Server memory, until you leave                          |
| Blurred still                       | While a one-to-one call connects, 20 by 15 dots of colour from your camera pass through the server to the other person, once per call. The server refuses anything bigger.                                        | Not kept                                                |
| Date of birth                       | Never sent. One under 18 leaves the date the person turns 18 in their browser.                                                                                                                                    | Until then, or until a face check passes                |
| Face check                          | The camera picture is checked in the browser and never sent. If the answer is no, the browser keeps the time of the next try.                                                                                     | Picture not kept, time until the next check that passes |
| Messages                            | Server memory, the first 50 and last 150 of a chat, or of each person in a room                                                                                                                                   | Ten minutes after the chat, unless reported             |
| Reports                             | `moderation.json`: reason, note, those messages (left out when one address sends very many reports about another), and for each person a random device id and a keyed hash of the IP address                      | 90 days                                                 |

Your web server or hosting company may keep its own logs.

## If you run a public server

1. Set `ADMIN_TOKEN` and read reports every day. [How to](DEPLOY.md#moderation).
2. Report child abuse to the police. In Mauritius: 999 or 112, the Child Development Unit on 113, and Cyber@86999 on 86999.
3. Check your duties under the Data Protection Act 2017 and the Cybersecurity and Cybercrime Act 2021 with someone qualified. This page is not legal advice.
