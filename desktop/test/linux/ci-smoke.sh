#!/bin/bash
# Release check (run in the test container with the unpacked build at /app):
# VizJam must hear the test beat, lock its tempo, and read the stand-in Spotify.
log=/tmp/smoke.log
APP=/app/vizjam SECONDS_TO_RUN=40 SCREENSHOT_AT=36 VIZJAM_DEBUG=engine bash /test/run.sh > "$log" 2>&1
grep -E "^\[engine\]" "$log" | tail -4
fail=0
grep -qE '"locked":true' "$log" || { echo "::error::VizJam never locked onto the test beat"; fail=1; }
grep -qE '"bpm":12[2-6]' "$log" || { echo "::error::VizJam didn't find the test beat's 124 BPM"; fail=1; }
grep -q "spotify=playing:Titanium" "$log" || { echo "::error::VizJam didn't read the track from MPRIS"; fail=1; }
[ $fail = 0 ] && echo "Linux smoke test passed."
exit $fail
