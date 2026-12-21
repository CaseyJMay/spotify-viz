// Sends the live analysis to another screen on the home network (a TV, a
// tablet) through the desktop app, only while one is watching. The other
// screen runs its own music engine on these moments, so it sees exactly the
// beats and drops this computer hears.
import { onMusicInput } from "../audio/live";
import { BUCKET_COUNT } from "../audio/buckets";
import { getBridge, type ScreenFeed } from "./bridge";

const INTERVAL_MS = 33;

// Three significant figures keep quiet bands meaningful and the stream small.
const compact = (v: number) => (v > 0 && Number.isFinite(v) ? +v.toPrecision(3) : 0);

export function startScreenFeed(): void {
  const screen = getBridge()?.screen;
  if (!screen) return;
  let watching = false;
  let batch: ScreenFeed = { t: [], b: [] };
  let lastSent = 0;
  screen.onWatching((on) => {
    watching = on;
    batch = { t: [], b: [] };
  });
  onMusicInput((bands, now) => {
    if (!watching) return;
    const levels = new Array<number>(BUCKET_COUNT);
    for (let i = 0; i < BUCKET_COUNT; i++) levels[i] = compact(bands[i]);
    batch.t.push(Math.round(now * 10) / 10);
    batch.b.push(levels);
    if (now - lastSent < INTERVAL_MS) return;
    lastSent = now;
    screen.publish(batch);
    batch = { t: [], b: [] };
  });
}
