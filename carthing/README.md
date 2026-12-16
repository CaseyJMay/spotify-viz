# VizJam for Car Thing

VizJam on a Spotify Car Thing: what's playing, a spinning record, and Veil or Orbit moving
with the beat over a nebula. The dial sets your computer's volume.

It runs inside [DeskThing](https://deskthing.app), which drives the Car Thing from your
computer. The VizJam desktop app does the listening; this app shows it on the Car Thing.

## What you need

- A Car Thing flashed for DeskThing (see [carthing.wiki](https://carthing.wiki)).
- **DeskThing 0.11 or later** on your computer, from [deskthing.app](https://deskthing.app/releases).
- **VizJam 0.5.1 or later** on the same computer, from the
  [latest release](https://github.com/CaseyJMay/spotify-viz/releases/latest).

## Install

1. Download `VizJam-CarThing-<version>.zip` from the
   [latest release](https://github.com/CaseyJMay/spotify-viz/releases/latest).
2. In DeskThing, open the apps page and click **Upload Local File**, then choose the zip.
3. Plug in the Car Thing. VizJam appears in its app list (press the back button to see it).

## Every day

Have VizJam and DeskThing open on the computer, then plug in the Car Thing. VizJam opens at
login on its own. To have DeskThing do the same, turn on **Auto Start** in its settings.

If VizJam isn't running, the Car Thing says so and waits for it.

## Controls

| | |
|---|---|
| Turn the dial | Volume (Mac and Linux) |
| Press the dial | Play or pause; hold to skip |
| Tap the record | Now playing ⇄ full-screen visualizer |
| Tap elsewhere, full screen | Switch between Veil and Orbit |
| Buttons on screen | Previous, play/pause, next |

## Linux notes

DeskThing talks to the Car Thing over ADB. If DeskThing can't see it, add a udev rule so
your user can reach the device, then unplug and replug it:

```bash
echo 'SUBSYSTEM=="usb", ATTR{idVendor}=="1d6b", ATTR{idProduct}=="1014", MODE="0666"' | sudo tee /etc/udev/rules.d/51-carthing.rules
sudo udevadm control --reload-rules
```

Volume control uses `pactl`, which PulseAudio and PipeWire both provide.

## How it works

The VizJam desktop app serves a link on `127.0.0.1:47615` that only this computer can reach.
This app's DeskThing server connects to it, passes the song and about 30 beat frames a second
to the Car Thing, and sends play, skip and volume back. It also registers as a DeskThing music
source, so DeskThing's own screens show your song without a Spotify login.

## Build

```bash
npm ci
npm run build        # dist/VizJam-CarThing-<version>.zip
npm run dev          # http://localhost:5173/?demo previews without a Car Thing
```

The Car Thing runs Chrome 69 on a slow chip, so the build targets Chrome 69 and soft layers are
drawn at half resolution.
