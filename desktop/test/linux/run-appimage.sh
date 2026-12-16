#!/bin/bash
# Runs the AppImage like a user's double-click. MODE=fuse mounts it with FUSE
# (as on a desktop); otherwise the runtime has to extract it first.
cp /pkg/VizJam-*-arm64.AppImage /tmp/VizJam.AppImage && chmod +x /tmp/VizJam.AppImage
if [ "${MODE:-}" = fuse ]; then
  apt-get update -qq >/dev/null 2>&1; apt-get install -y -qq fuse3 >/dev/null 2>&1
  echo "[appimage] fusermount: $(command -v fusermount3 fusermount | head -1)"
fi
cat > /tmp/vizjam-appimage <<'X'
#!/bin/bash
exec /tmp/VizJam.AppImage "$@"
X
chmod +x /tmp/vizjam-appimage
APP=/tmp/vizjam-appimage SECONDS_TO_RUN=30 SCREENSHOT_AT=26 VIZJAM_DEBUG=engine bash /test/run.sh 2>&1 \
  | grep -vE "Gtk|dbus/bus|gpu|GPU|viz_main|command_buffer|SharedImage|angle|libva|dri3|cd: /app" | grep -E "^\[(engine|fake|test)|rror|fuse|FUSE|mount" | tail -4
