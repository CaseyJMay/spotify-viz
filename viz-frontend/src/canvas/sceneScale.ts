// The scene (record, visual, background) is designed for a 1280x800 window. In
// a smaller window it shrinks with the window, so the record keeps the same
// share of the screen and the visuals stay clear of the track card. Larger
// windows keep the designed size.
const DESIGN_WIDTH = 1280;
const DESIGN_HEIGHT = 800;
const SMALLEST = 0.6;

export function sceneScale(width = window.innerWidth, height = window.innerHeight): number {
  return Math.max(SMALLEST, Math.min(1, width / DESIGN_WIDTH, height / DESIGN_HEIGHT));
}
