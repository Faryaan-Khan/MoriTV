# Contributing

Thank you for helping. Code, translations, design and bug reports are all welcome, in Kreol, French or English.

## Set up

You need Node.js 22.18 or newer.

```sh
git clone https://github.com/Faryaan-Khan/MoriTV.git
cd MoriTV
npm install
npm run dev
```

Open http://localhost:3000 in two browser windows, one of them private, to talk to yourself. The two windows must not share storage, because MoriTV never matches a browser with itself.

## Before you open a pull request

```sh
npm run check      # formatting, lint, types, unit tests
npm run test:e2e   # a real video call between two browsers
```

The browser test uses Playwright's Chromium, which you get with `npx playwright install chromium`. To use Chrome instead, set `PLAYWRIGHT_CHANNEL=chrome`.

- Start from an issue. For anything large, talk it through in [Discussions](https://github.com/Faryaan-Khan/MoriTV/discussions) first.
- Keep each pull request to one change. They are squashed into one commit, so the title becomes the commit message. Write it as [Conventional Commits](https://www.conventionalcommits.org): `feat: …`, `fix: …`, `docs: …`.
- Text that people see goes in `web/src/i18n.ts` in all three languages. If you are unsure of one, say so in the pull request.
- Ask how a stranger could misuse your change, and write the answer in the pull request.

## Translations

Kreol follows Grafi Larmoni. To fix wording, open a translation issue or edit `web/src/i18n.ts`.

## Releases

MoriTV follows [Semantic Versioning](https://semver.org).

1. In a pull request, change `version` in `package.json` and move the changelog's "Unreleased" notes under the new version.
2. After it is merged, tag that commit: `git tag v0.2.0 && git push origin v0.2.0`.

The release workflow then publishes the container image and the release notes.
