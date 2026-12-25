# Running your own server

Browsers only allow camera access over HTTPS, so a public server needs a domain name.

## With Docker Compose

You need a Linux machine with a public IP address, Docker, and a domain pointing at it. This runs MoriTV, HTTPS through Caddy, and a TURN server.

```sh
git clone https://github.com/Faryaan-Khan/MoriTV.git
cd MoriTV
cp .env.example .env    # then fill it in
docker compose up -d
```

Video goes through your TURN server, so that strangers never learn each other's IP address. That uses your bandwidth: roughly 1 to 2 GB for an hour-long call. Set `RELAY_ONLY=false` to let browsers connect directly when they can.

Open these ports: 80 and 443 (TCP), 3478 (TCP and UDP), 49160 to 50159 (UDP). A call uses four ports in the last range, so there is room for about 250 calls at once.

If your provider gives the machine a private address and translates the public one, as Oracle Cloud, AWS and Google Cloud do, set `PRIVATE_IP` as well. Without it, every relayed call fails.

Point the domain at the machine with an A record only. Docker hides the address of visitors who arrive over IPv6, so a ban on one of them would reach all of them.

Do not run other UDP services on this machine that trust its private address. The TURN server can reach that address, because calls between two of its own users need it.

For a free server near Mauritius, follow the [Oracle Cloud guide](ORACLE.md).

### Group rooms and live broadcasts

These are off by default, because they need a video server and much more bandwidth: up to about 56 GB an hour for a broadcast with 100 viewers, and 7 GB an hour for a full room. To turn them on:

1. In `.env`, set `COMPOSE_PROFILES=rooms` and a new `LIVEKIT_API_SECRET`.
2. Open two more ports: 7881 (TCP) and 7882 (UDP).
3. Run `docker compose up -d`.

`MAX_GROUP_ROOMS`, `MAX_BROADCASTS` and `MAX_VIEWERS` limit how much runs at once. They do not limit the total for the month, so watch your traffic.

### Update

```sh
git pull && docker compose pull && docker compose up -d
```

### Back up and restore

Reports and bans are one small file. Run this on your own computer, so that the copy survives if the server does not:

```sh
ssh you@your.server 'cd MoriTV && docker compose exec -T moritv cat /data/moderation.json' > moderation.json
```

The file does not exist until the first report. Keep a copy of `.env` too: without the same `SECRET`, the bans in the backup no longer match anyone. Both files are private, and the server deletes reports after 90 days, so do not keep old copies for longer.

To restore, copy the file to the server and run this in the `MoriTV` folder:

```sh
docker compose stop moritv
docker compose run --rm -T --no-deps moritv sh -c 'cat > /data/moderation.json' < moderation.json
docker compose up -d
```

## Without a server or a bank card

[Render](RENDER.md) runs MoriTV for free, with video through ExpressTURN's free plan. It is good for trying it with friends, but it sleeps when nobody visits and forgets bans when it restarts.

## Without TURN

`docker run -p 3000:3000 -e SECRET=… -v moritv:/data ghcr.io/faryaan-khan/moritv` behind any HTTPS proxy is enough to try it. Calls between two strict networks, which includes many mobile ones, will not connect without TURN.

## Settings

| Variable                         | Default           | Meaning                                                                                                                                      |
| -------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `SECRET`                         | random            | Signs device tokens and hashes addresses. Required in production, 32 characters or more. Changing it lifts every ban.                        |
| `ADMIN_TOKEN`                    | off               | Turns on the admin API. 32 characters or more.                                                                                               |
| `PORT`                           | `3000`            |                                                                                                                                              |
| `DATA_DIR`                       | `data`            | Where reports and bans are saved. Keep it on a disk that survives restarts.                                                                  |
| `ALLOWED_ORIGINS`                | own host          | Other sites that may connect, separated by commas                                                                                            |
| `TRUSTED_PROXIES`                | `0`               | How many proxies in front of the server add to the address header                                                                            |
| `CLIENT_IP_HEADER`               | `x-forwarded-for` | The header those proxies use                                                                                                                 |
| `STUN_URLS`                      | Google's          | Separated by commas. Empty for none.                                                                                                         |
| `TURN_URLS`, `TURN_SECRET`       | none              | A TURN server that uses coturn's `use-auth-secret`                                                                                           |
| `TURN_USERNAME`, `TURN_PASSWORD` | none              | Instead of `TURN_SECRET`, for a TURN service with one fixed login. Every visitor's browser receives it, so anyone can use up your allowance. |
| `RELAY_ONLY`                     | `false`           | Sends all video through TURN, which hides people's IP addresses from each other and uses your bandwidth                                      |
| `REPORTS_TO_BAN`                 | `3`               | Different addresses that must report someone within a day                                                                                    |
| `MAX_CONNECTIONS_PER_IP`         | `50`              | Mobile networks put many people behind one address, so do not set it low                                                                     |

**Get `TRUSTED_PROXIES` right.** Behind a proxy with `0`, everyone seems to share one address, so one ban keeps every new visitor out for an hour. With a number that is too high, people can fake their address.

## Moderation

```sh
AUTH="Authorization: Bearer $ADMIN_TOKEN"
curl -H "$AUTH" https://your.domain/api/admin/reports                             # newest first
curl -H "$AUTH" -X PUT "https://your.domain/api/admin/reports/ID/ban?hours=168"   # ban for a week
curl -H "$AUTH" -X DELETE https://your.domain/api/admin/reports/ID/ban            # lift the ban
```

In each report, `reportsAgainst` is the number of reports about the same browser. If it is high and nobody was banned, many of the reporters shared one network. Read those first.

`GET /healthz` tells a monitor that the server is up.
