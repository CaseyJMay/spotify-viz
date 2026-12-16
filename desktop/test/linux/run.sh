#!/bin/bash
# Runs inside the container: brings up a Linux desktop session, plays the test
# beat into the default output, stands in for Spotify, then runs VizJam with its
# self-test and engine logging for $SECONDS_TO_RUN seconds.
set -u
export DISPLAY=:99 XDG_RUNTIME_DIR=/tmp/xdg; mkdir -p $XDG_RUNTIME_DIR; chmod 700 $XDG_RUNTIME_DIR
Xvfb :99 -screen 0 1280x800x24 >/dev/null 2>&1 &
eval "$(dbus-launch --sh-syntax)"
pulseaudio -D --exit-idle-time=-1 --system=false --disallow-exit -n \
  --load="module-null-sink sink_name=speakers sink_properties=device.description=Speakers" \
  --load="module-native-protocol-unix" 2>/dev/null
sleep 1; pactl set-default-sink speakers
python3 /test/make_beat.py /tmp/beat.wav
python3 /test/fake_spotify.py & sleep 1
( while true; do paplay /tmp/beat.wav; done ) &
cd /app
APP="${APP:-/app/vizjam}"
timeout "${SECONDS_TO_RUN:-40}" env VIZJAM_SELFTEST="${SELFTEST:-}" VIZJAM_DEBUG="${VIZJAM_DEBUG:-engine}" "$APP" --no-sandbox ${EXTRA_ARGS:-} 2>&1 \
  | grep --line-buffered -v -E "dri3|libva|Gtk-WARNING|dbus/bus|viz_main_impl|gpu_init|command_buffer|sandbox_linux|ui/gl|angle|gles2|GPU process|SharedImage|Fontconfig" &
APP_PID=$!
[ -n "${SCENARIO:-}" ] && bash /test/scenario.sh &
if [ -n "${PA_DEBUG:-}" ]; then
  ( for i in $(seq 1 12); do
      lvl=$(timeout 1 parec -d speakers.monitor --raw --rate=8000 --channels=1 --format=s16le 2>/dev/null | python3 -c "import sys,array; a=array.array('h', sys.stdin.buffer.read()); print(max((abs(x) for x in a), default=0))")
      echo "[pa] monitor peak $lvl / 32767"; sleep 1
    done ) &
  sleep 12; echo "[pa] monitor volume: $(pactl list sources | grep -A12 'Name: speakers.monitor' | grep -m1 'Volume:' | sed 's/^\s*//')"; echo "[pa] sources:"; pactl list sources short; echo "[pa] recording streams:"; pactl list source-outputs | grep -E "Source Output|Source:|application.name|media.name|Corked|Mute" ; echo "[pa] playing streams:"; pactl list sink-inputs short; fi
sleep "${SCREENSHOT_AT:-25}"; import -window root /out/screen.png 2>/dev/null && echo "[test] screenshot saved"
wait $APP_PID
kill $(jobs -p) 2>/dev/null; pulseaudio -k 2>/dev/null; exit 0
