// Whether this page is running on another screen (a TV, a tablet) served by the
// VizJam desktop app. screen.html sets the flag before anything loads.
export const IS_SCREEN =
  typeof window !== "undefined" && (window as unknown as { __VIZJAM_SCREEN__?: boolean }).__VIZJAM_SCREEN__ === true;
