# VizJam for Mac, Windows and Linux

The VizJam visualizer as a desktop app. Nobody shares a tab and nothing reads the screen.
Windows and Linux specifics are in [VizJam for Windows](#vizjam-for-windows) and
[VizJam for Linux](#vizjam-for-linux) below; the rest applies to all three.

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
`viz-frontend/src/native/bridge.ts`). vizjam.app itself is now a download page
(`viz-frontend/site/`), not the visualizer.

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

### The music engine

Everything that reacts to music reads one analysis,
[`viz-frontend/src/audio/engine.ts`](../viz-frontend/src/audio/engine.ts): levels that
adapt to the song's own loudness, kick/snare/hat hits, tempo and beat phase (with a
confidence and downbeats), and song sections (calm, steady, build, drop, breakdown).
It runs every animation frame; visuals, ripples, backgrounds and Fun Mode all use it.

- Tests: `npm run test:regressions` in `viz-frontend` plays synthesized tracks with
  known tempos, volumes and breakdowns through it.
- Watch it live: `open --env VIZJAM_DEBUG=engine dist/mac-arm64/VizJam.app` logs tempo,
  lock, section and kick rate every 2 s to stdout. On the website, open the page with
  `?debug=engine` and call `window.__vizjamMusic()` in the console.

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
`.github/release-notes.md` for what testers do.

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

`.github/workflows/release.yml` builds both DMGs (on macOS), the Windows installers for x64
and arm64 (on Windows) and the Linux AppImages and `.deb`s for x64 and arm64 (on Ubuntu),
smoke-tests the x64 Windows and Linux builds, then publishes one release with all of them
when you push a tag that matches `version` in `package.json`:

```bash
git tag v0.4.0 && git push origin v0.4.0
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
- Windows builds aren't code-signed, so SmartScreen asks "Run anyway" on first install.
  A code-signing certificate (or Azure Trusted Signing) removes that.

## VizJam for Windows

Same app, same page; the parts that differ:

- **Audio:** the same loopback as the Mac (Windows supports it natively). No permission
  prompt.
- **Track info + album art:** from Windows' media controls (the ones the volume flyout and
  lock screen show), which Spotify reports to with its artwork. `windows/media.ps1` is a
  small Windows PowerShell helper that stays running and answers one line of JSON per
  request (`spotify-windows.cjs`). It prefers Spotify's own session, then whatever
  Windows calls current (e.g. a browser playing the Spotify web player). Play/pause/next go
  back the same way.
- **Tray:** closing the window keeps VizJam in the system tray. "Open at Login" starts it
  hidden there.
- **Install:** a one-click NSIS installer per chip (`VizJam-<version>-x64.exe`,
  `-arm64.exe`), installed for the current user (no admin). `npm run dist:win` builds both;
  cross-building from a Mac works.
- **Tests:** `test/windows/ci-smoke.ps1` runs in the release workflow: a stand-in "Spotify"
  plays the test beat through Windows' media player and reports it as "Titanium".
- Artwork comes from the media controls' thumbnail, which is smaller than Spotify's own
  (often 300 px).

## VizJam for Linux

Same app, same page; the parts that differ:

| | macOS | Linux |
| --- | --- | --- |
| Audio | Loopback via the share handler | Loopback via the share handler, which on Linux records the **monitor of the default output** (PulseAudio, or PipeWire's PulseAudio layer). No prompt. The "video" half of the request is VizJam's own window, so Wayland never shows a screen picker. |
| Track info, controls | AppleScript (`spotify.cjs`) | MPRIS over D-Bus (`spotify-linux.cjs`, via `dbus-next`). Also works with spotifyd and ncspot. |
| Menu bar / tray | Menu bar icon | System tray icon (StatusNotifier). GNOME needs the AppIndicator extension, which Ubuntu ships. The window's menu bar hides; Alt shows it. |
| Open at login | Login item | `~/.config/autostart/vizjam.desktop`, starting hidden in the tray (`--hidden`). |
| Updates | Offers the DMG for this chip | Offers the AppImage or `.deb`, whichever this copy came from. |
| Packages | DMG | AppImage (static runtime: needs only `fusermount`, not libfuse2) and `.deb` |

Linux details that matter:

- **Voice processing off.** The Linux capture asks Chromium for no echo cancellation, noise
  suppression or auto gain (`viz-frontend/src/native/linuxAudio.ts`). With auto gain on,
  Chromium turns the monitor's volume down until the music is near silence.
- **Changing outputs.** `linux.cjs` watches the default output (`pactl`); when it changes
  (headphones, HDMI) the page swaps to the new monitor without stopping the visuals.
- **Spotify's position.** Spotify for Linux always reports position 0, so VizJam counts it
  from each track change. When VizJam first sees a song already playing, it hides the
  progress line until the next song.

### Build and test without a Linux machine

```bash
npm run dist:linux                                   # AppImage + .deb, x64 and arm64
npx electron-builder --linux dir --arm64             # quick unpacked build
```

`test/linux/` runs a build headlessly in Docker: a virtual display, a PulseAudio server
playing a test beat (groove, breakdown, drop), and a stand-in for Spotify's MPRIS service.

```bash
docker build -t vizjam-linux-test test/linux
docker run --rm --shm-size=1g -v "$PWD/dist/linux-arm64-unpacked:/app:ro" \
  -v "$PWD/test/linux:/test:ro" -v /tmp/vizjam-out:/out \
  -e APP=/app/vizjam -e SCENARIO=1 -e VIZJAM_DEBUG=engine,level -e SECONDS_TO_RUN=58 \
  vizjam-linux-test bash /test/run.sh
```

`SCENARIO=1` drives the app with keys (play/pause, next), switches the output device
mid-song, opens Settings, turns on Open at Login and relaunches, saving screenshots to
`/out`. `install-deb.sh` and `run-appimage.sh` (mount `dist` at `/pkg`) test the packages
the way users install them; the AppImage needs `--device /dev/fuse --cap-add SYS_ADMIN`.
