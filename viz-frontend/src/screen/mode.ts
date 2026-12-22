// Whether this page is running on another screen (a TV, a tablet) served by the
// VizJam desktop app. screen.html sets the flag before anything loads.
export const IS_SCREEN =
  typeof window !== "undefined" && (window as unknown as { __VIZJAM_SCREEN__?: boolean }).__VIZJAM_SCREEN__ === true;

/** This page is the picture the desktop app films for a TV: always full quality. */
export const IS_SCENE = IS_SCREEN && new URLSearchParams(window.location.search).has("scene");
