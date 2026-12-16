## Install VizJam for Mac

1. Download the DMG for your Mac: **arm64** for Apple silicon (M1 and later), **x64** for Intel.
2. Open it and drag **VizJam** into **Applications**.
3. **First open only:** VizJam isn't signed by Apple yet, so macOS blocks it the first time.
   - **macOS 15 or later:** open VizJam, click **Done**, then go to System Settings ›
     Privacy & Security, scroll down and click **Open Anyway**.
   - **macOS 13–14:** Control-click VizJam in Applications, choose **Open**, then **Open** again.
4. Allow the two one-time prompts: **Screen & System Audio Recording** (VizJam only uses the sound)
   and **control Spotify** (for the track name and album art).

After that, VizJam sits in the menu bar and opens when Spotify starts playing. Updating to a
new version keeps your permissions.

Requires macOS 13 or later and the Spotify desktop app.

## Install VizJam for Linux

- **Ubuntu, Debian, Pop!_OS, Mint:** download the `.deb` (**amd64** for most PCs, **arm64**
  for ARM machines) and open it, or run `sudo apt install ./VizJam-*.deb`. VizJam then appears
  in your app menu.
- **Fedora, Arch and others:** download the `.AppImage`, make it executable
  (right-click › Properties › Allow executing, or `chmod +x VizJam-*.AppImage`) and open it.

There's nothing to set up: VizJam listens to whatever your computer plays (PulseAudio or
PipeWire) and reads the track and artwork from the Spotify app. It sits in the system tray and
opens when Spotify starts playing. On GNOME, the tray icon needs the AppIndicator extension,
which Ubuntu includes.
