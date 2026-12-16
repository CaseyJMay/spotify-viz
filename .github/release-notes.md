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

## Install VizJam for Windows

1. Download the installer for your PC: **x64** for most PCs, **arm64** for ARM laptops
   (Snapdragon, Surface Pro X).
2. Open it. VizJam installs for your account (no admin needed) and opens.
3. **First install only:** VizJam isn't code-signed yet, so Windows SmartScreen may say
   "Windows protected your PC". Click **More info**, then **Run anyway**.

There's nothing else to set up: VizJam listens to whatever your PC plays and reads the track and
artwork from the Spotify app. It sits in the system tray (click the **^** arrow if it's hidden)
and opens when Spotify starts playing. To update, run the new installer.

Requires Windows 10 or 11 and the Spotify app.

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

## VizJam on a Car Thing

If you have a Spotify Car Thing set up with [DeskThing](https://deskthing.app), it can show
VizJam: the song, a spinning record and the visualizer, with the dial as a volume knob.

1. Install VizJam (above) and DeskThing on the same computer.
2. Download `VizJam-CarThing-*.zip`, then in DeskThing's apps page click **Upload Local File**
   and choose it.
3. Plug in the Car Thing and open VizJam from its app list.

Keep VizJam and DeskThing open while you use it.
