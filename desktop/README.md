# VizJam for Mac

The VizJam visualizer as a Mac app. Nobody shares a tab and nothing reads the screen:

- **Audio:** Electron answers the page's `getDisplayMedia()` with the Mac's own audio
  (loopback), so the visualizer's Web Audio code runs unchanged.
- **Track info + album art:** read from the Spotify desktop app through its built-in
  AppleScript support (title, artist, album, cover image, position). No Spotify developer
  key or login.
- **Controls:** play/pause/next go back to Spotify the same way. Shortcuts: Space,
  ⌘→ and ⌘←; F toggles full screen; V cycles visual styles; ⌘, opens Settings.
  The on-screen controls and cursor fade after three still seconds.
- **Menu bar:** closing the window keeps VizJam in the menu bar. With "Open When Music
  Starts" on, the window comes back when Spotify starts playing.
- **Updates:** checks GitHub Releases every 6 hours and offers the new DMG. It can't
  install updates itself until builds are signed with an Apple Developer ID.
- Remembers its window position, and the visualizer, background and effect choices.
- **Look:** the interface ("Afterglow") lives in `viz-frontend` and is shared with
  vizjam.app: tokens in `src/index.css`, the Now Playing overlay, Settings sheet and
  first-run screen in `src/components/`. Accent colours follow the album art.

The page detects the app through `window.vizjam` (see `preload.cjs` and
`viz-frontend/src/native/bridge.ts`). In a normal browser that's missing, and vizjam.app
behaves as before, except that Mac visitors also see a "get VizJam for Mac" link.

## Develop

```bash
npm install
npm start          # builds ../viz-frontend, then runs the app from source
```

Icons (app, menu bar, website) are all generated from the Halo mark:
`npm run icons` (needs `brew install librsvg imagemagick`).

For live-reload, run `npm run dev` in `viz-frontend` (Vite on :3000) and `npm run dev`
here. `VIZJAM_SELFTEST=1` logs whether loopback audio arrives (with its peak level) and
what Spotify reports.

macOS charges permission requests from an app started in a terminal or editor to that
host app. To test permissions the way users see them, use a packaged build:

```bash
npm run dist       # dist/VizJam-<version>-arm64.dmg and -x64.dmg, plus dist/mac*/VizJam.app
open dist/mac-arm64/VizJam.app
```

## One-time macOS permissions

| macOS | Prompt |
| --- | --- |
| 13.0 – 14.1 | Screen Recording. Confirmed working on 13.1. Once denied, it can only be turned on in System Settings, and the app must be reopened. VizJam's permission screen links there. |
| 14.2 and later | Expected to be "System Audio Recording" (Core Audio tap). Not tested yet. |
| Any | "VizJam wants access to control Spotify" (Automation) |

If System Settings shows VizJam switched on but the app still asks, macOS is remembering
a copy with a different signature. **Reset VizJam's permission** on the permission screen
clears that entry (`tccutil reset ScreenCapture app.vizjam.desktop`) and reopens the app, so
macOS asks again.

## Signing

There's no Apple Developer ID yet, so builds are signed with **VizJam Self-Signed**
(`scripts/sign-mac.cjs`, run as electron-builder's `afterSign` hook). macOS ties privacy
permissions to that certificate rather than to each build, so **users keep their
permissions across updates**. Gatekeeper still blocks the first open; see
`.github/release-notes-mac.md` for what testers do.

- The certificate and its password are in `signing/`, which git ignores. **Back that folder
  up.** A new certificate means every user re-grants permissions once.
- The hook imports it into a throwaway keychain and deletes that keychain afterwards. It
  briefly adds the keychain to your keychain search list, because `codesign` requires that,
  and then restores the list.
- Without the certificate, builds fall back to ad-hoc signing and print a warning.
- No hardened runtime: macOS won't load Electron's framework under the hardened runtime with
  a self-signed or ad-hoc signature.

**With a Developer ID later:** in `package.json`, set `mac.identity` to the Developer ID,
set `hardenedRuntime` to true, remove `afterSign`, add notarization, and switch updates to
`electron-updater` for silent installs. The change of signing identity makes users grant
permissions once more.

## Releasing

`.github/workflows/release-mac.yml` builds both DMGs on GitHub and publishes a release when
you push a tag that matches `version` in `package.json`:

```bash
git tag v0.3.0 && git push origin v0.3.0
```

One-time setup: add repository secrets `VIZJAM_SIGN_P12_BASE64` (`base64 -i
signing/vizjam-self-signed.p12`) and `VIZJAM_SIGN_PASSWORD` (the contents of
`signing/password.txt`). The workflow refuses to publish a build that isn't signed with
that certificate.

## Known gaps

- Loopback hears everything the Mac plays, not only Spotify. Spotify-only capture needs a
  native Core Audio process tap (macOS 14.2+).
- Untested on macOS 14.2 and later, including whether those versions also ask for Screen
  Recording when the audio comes from the tap.
- Fun Mode's GIFs (24 MB) ship in the app. Several show celebrities or trademarked
  characters; swap them out before sharing widely.
- No Windows or Linux build yet.
