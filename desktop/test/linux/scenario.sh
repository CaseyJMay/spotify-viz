#!/bin/bash
# Drives a running VizJam (started by run.sh) like a person would.
# Runs inside the container alongside run.sh; screenshots go to /out.
export DISPLAY=:99
shot() { import -window root "/out/$1.png" 2>/dev/null && echo "[scenario] screenshot $1"; }
key() { xdotool search --name "VizJam" windowactivate --sync 2>/dev/null; xdotool key "$1"; echo "[scenario] key $1"; }
sleep 12; shot playing
key space; sleep 2; shot paused
key space; sleep 2
key ctrl+Right; sleep 3; shot next-track
echo "[scenario] switching output to headphones"
pactl load-module module-null-sink sink_name=headphones sink_properties=device.description=Headphones >/dev/null
pactl set-default-sink headphones
for id in $(pactl list short sink-inputs | awk '{print $1}'); do pactl move-sink-input "$id" headphones 2>/dev/null; done
sleep 8
echo "[scenario] recording from: $(pactl list source-outputs | grep -E '^\s*Source:' | tr -d '\t' | tr '\n' ' ')"
key ctrl+comma; sleep 2; shot settings
xdotool mousemove 1205 777 click 1; sleep 1; echo "[scenario] clicked Open at login"
echo "[scenario] autostart entry:"; cat ~/.config/autostart/vizjam.desktop 2>/dev/null | sed 's/^/    /' || echo "    (none)"
key Escape; sleep 1
xdotool search --name "VizJam" windowunmap 2>/dev/null; echo "[scenario] window hidden"; sleep 1
"$APP" --no-sandbox >/dev/null 2>&1 & sleep 3
echo "[scenario] after second launch, visible VizJam windows: $(xdotool search --onlyvisible --name VizJam 2>/dev/null | wc -l)"
shot reopened
