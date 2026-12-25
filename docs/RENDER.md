# Trying MoriTV free on Render

This runs MoriTV without a server of your own. [Render](https://render.com/docs/free) hosts the site and [ExpressTURN](https://www.expressturn.com/) relays the video.

## Set it up

1. Create a free ExpressTURN account and copy the username and password it gives you.
2. [Deploy to Render](https://render.com/deploy?repo=https://github.com/Faryaan-Khan/MoriTV). Sign in and paste the username and password when it asks.
3. Open the `onrender.com` address it shows on two phones and hold a call.

If ExpressTURN shows a server other than `free.expressturn.com:3478`, change `TURN_URLS` in Render to match.

## What it cannot do

- **It sleeps** after 15 minutes without visitors. The next visitor waits about a minute.
- **It forgets.** Reports and bans are lost whenever it sleeps, restarts or updates, so do not open it to strangers.
- **The relay login is not secret.** Every visitor's browser receives it, and anyone could use up the 1,000 GB a month, which is roughly 500 to 1,000 hours of calls. If the relay is used up, calls fail; they never fall back to showing people each other's IP address. To change the login, get a new one from ExpressTURN and set `TURN_USERNAME` and `TURN_PASSWORD` in Render.
- **Some networks block it.** The free relay only uses port 3478.
- **No group rooms or broadcasts.** They need a [server](DEPLOY.md).
