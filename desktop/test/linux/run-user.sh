#!/bin/bash
# Like run.sh, but the way a normal Linux desktop runs: a regular user (uid
# 1000) with the systemd-style session bus at /run/user/1000/bus.
set -u
id casey >/dev/null 2>&1 || useradd -m -u 1001 casey 2>/dev/null || useradd -m casey
U=$(id -u casey)
mkdir -p /run/user/$U && chown casey /run/user/$U && chmod 700 /run/user/$U
Xvfb :99 -screen 0 1280x800x24 >/dev/null 2>&1 &
sleep 1
cat > /tmp/as-user.sh <<INNER
export DISPLAY=:99 XDG_RUNTIME_DIR=/run/user/$U HOME=/home/casey
dbus-daemon --session --address=unix:path=/run/user/$U/bus --fork --nopidfile
export DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/$U/bus
echo "[user] \$(id -un) bus=\$DBUS_SESSION_BUS_ADDRESS"
[ -n "\${FAKE_ART_FILE:-}" ] && convert -size 64x64 xc:'#c03050' "\$FAKE_ART_FILE"
FAKE_BUS_NAME="\${FAKE_BUS_NAME:-org.mpris.MediaPlayer2.spotify}" FAKE_IDENTITY="\${FAKE_IDENTITY:-Spotify}" FAKE_ART="\${FAKE_ART:-https://i.scdn.co/image/ab67616d0000b273bdf4f2f0e19c1c1f2b6c5a8e}" FAKE_TRACKID_PREFIX="\${FAKE_TRACKID_PREFIX:-}" python3 /test/fake_spotify.py > /tmp/fake.log 2>&1 & sleep 1
echo "[user] fake as \${FAKE_BUS_NAME:-default}"; cd /app
timeout \${SECONDS_TO_RUN:-20} env VIZJAM_SELFTEST=1 /app/vizjam --no-sandbox 2>&1 | grep --line-buffered -E "selftest\\] spotify|\\[spotify\\]" | cut -c1-260 | head -10
INNER
chmod +x /tmp/as-user.sh
su casey -s /bin/bash -c "SECONDS_TO_RUN=${SECONDS_TO_RUN:-20} FAKE_BUS_NAME=${FAKE_BUS_NAME:-} FAKE_IDENTITY='${FAKE_IDENTITY:-}' FAKE_ART=${FAKE_ART:-} FAKE_ART_FILE=${FAKE_ART_FILE:-} FAKE_TRACKID_PREFIX=${FAKE_TRACKID_PREFIX:-} bash /tmp/as-user.sh"
