#!/bin/bash
# Installs the .deb like a user would, then runs it from the menu's command.
set -e
apt-get update -qq >/dev/null 2>&1
apt-get install -y -qq /pkg/VizJam-*-${DEB_ARCH:-arm64}.deb >/tmp/apt.log 2>&1 || { tail -20 /tmp/apt.log; exit 1; }
echo "[deb] installed: $(dpkg -s vizjam-desktop 2>/dev/null | grep -E '^(Package|Version)' | tr '\n' ' ')"
echo "[deb] launcher: $(grep -E '^(Name|Exec|Icon|Categories|StartupWMClass)=' /usr/share/applications/vizjam.desktop | tr '\n' ' ')"
echo "[deb] icon: $(ls /usr/share/icons/hicolor/*/apps/vizjam.png 2>/dev/null | wc -l) sizes"
echo "[deb] command: $(command -v vizjam)"
APP=$(command -v vizjam) SECONDS_TO_RUN=${RUN_SECONDS:-24} SCREENSHOT_AT=$(( ${RUN_SECONDS:-24} - 4 )) VIZJAM_DEBUG=engine bash /test/run.sh 2>&1 | grep -vE "Gtk|dbus/bus|viz_main|command_buffer|SharedImage|angle|libva|dri3" | tail -${TAIL:-5}
