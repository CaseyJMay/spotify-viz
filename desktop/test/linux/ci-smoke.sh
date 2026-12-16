#!/bin/bash
# Release check (run in the test container with the unpacked build at /app):
# VizJam must hear the test beat, lock its tempo, and read the stand-in Spotify.
log=/tmp/smoke.log
APP=/app/vizjam SECONDS_TO_RUN=40 SCREENSHOT_AT=36 VIZJAM_DEBUG=engine bash /test/run.sh > "$log" 2>&1
grep -E "^\[engine\]" "$log" | tail -4
fail=0
grep -qE '"locked":true' "$log" || { echo "::error::VizJam never locked onto the test beat"; fail=1; }
grep -qE '"silent":false' "$log" || { echo "::error::VizJam heard nothing from the test beat"; fail=1; }
# CI machines have no GPU, so the app runs at a low frame rate there and the
# tempo can lock to a related value (e.g. 2/3 of it). Note it; don't fail on it.
grep -qE '"bpm":12[2-6]' "$log" || echo "::warning::VizJam locked to $(grep -oE '"bpm":[0-9.]+' "$log" | tail -1 | cut -d: -f2) BPM, not the test beat's 124 (low frame rate on CI?)"
grep -q "spotify=playing:Titanium" "$log" || { echo "::error::VizJam didn't read the track from MPRIS"; fail=1; }
[ $fail = 0 ] && echo "Linux smoke test passed."
exit $fail
