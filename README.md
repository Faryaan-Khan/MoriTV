<p align="center">
  <img src="docs/brand/logo.svg" alt="" width="260" />
</p>
<h1 align="center">MoriTV</h1>
<p align="center">
  Random one-to-one video chat for Mauritius.<br />
  <i>Zwenn enn nouvo dimounn. Koz enn ti koze.</i>
</p>
<p align="center">
  <a href="https://github.com/Faryaan-Khan/MoriTV/actions/workflows/ci.yml"><img src="https://github.com/Faryaan-Khan/MoriTV/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/Faryaan-Khan/MoriTV/releases"><img src="https://img.shields.io/github/v/release/Faryaan-Khan/MoriTV" alt="Release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Faryaan-Khan/MoriTV" alt="MIT licence" /></a>
</p>

![A video chat in MoriTV between two people, both computer-generated](docs/images/room.png)

Press one button and you are face to face with somebody else from the island, or a Mauritian far from home. Press again to meet the next person. Like Omegle or OmeTV, but made for here, open source, and yours to run.

## What you get

- **Video, voice and text** with one stranger at a time, encrypted between the two browsers
- **Group rooms and live broadcasts**, if you run a [LiveKit](https://github.com/livekit/livekit) video server next to it
- **Kreol, French and English**, and matching by language and interests
- **A flag for where you are**, and your part of the island if you share your location, such as "North" or "Rodrigues". Never anything more exact
- **No account and no recording**
- **Strangers start blurred.** Your own browser looks for nudity before it shows their video. It helps, but it makes mistakes
- **Report and block** always one tap away, automatic bans, and Mauritian help numbers in the app
- **Phone and computer**, in the browser, nothing to install

MoriTV is for people aged 18 and over. Before you run a public server, read [what the safety features can and cannot do](docs/SAFETY.md).

## Try it

You need Node.js 22.18 or newer.

```sh
git clone https://github.com/Faryaan-Khan/MoriTV.git
cd MoriTV
npm install
npm run dev
```

Open http://localhost:3000 in a normal window and in a private one, and call yourself.

To put it online with HTTPS and a TURN server, follow the [deployment guide](docs/DEPLOY.md).

## Learn more

- [How it works](docs/ARCHITECTURE.md)
- [Safety and privacy](docs/SAFETY.md)
- [Running your own server](docs/DEPLOY.md)
- [Changelog](CHANGELOG.md)

## Take part

Fixing a Kreol sentence helps as much as fixing code. Start with the [contributing guide](CONTRIBUTING.md), pick a [good first issue](https://github.com/Faryaan-Khan/MoriTV/labels/good%20first%20issue), or say hello in [Discussions](https://github.com/Faryaan-Khan/MoriTV/discussions).

## Credits

Made by [Faryaan Khan](https://github.com/Faryaan-Khan). The matching rules follow [omigo](https://github.com/gnuns/omigo) by Gabriel Nunes (MIT). The video check uses [NSFWJS](https://github.com/infinitered/nsfwjs) (MIT) and [TensorFlow.js](https://github.com/tensorflow/tfjs) (Apache 2.0), and the face check [face-api](https://github.com/vladmandic/face-api) (MIT). Group rooms and broadcasts run on [LiveKit](https://github.com/livekit/livekit) (Apache 2.0). Countries come from [DB-IP](https://db-ip.com) (CC BY 4.0), flags from [flag-icons](https://github.com/lipis/flag-icons) (MIT) and icons from [Material Symbols](https://github.com/google/material-design-icons) (Apache 2.0). The typeface is [Rubik](https://github.com/googlefonts/rubik) (OFL).

[MIT licence](LICENSE)
