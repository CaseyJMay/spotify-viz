import { useEffect, useState } from "react";

const IDLE_AFTER_MS = 3000;

/**
 * The on-screen chrome (top bar, transport, cursor) shows while the person is
 * moving the pointer or typing, and fades after a few still seconds so the
 * visual has the whole window. `pinned` keeps it up, e.g. while paused or
 * while settings are open.
 */
export function useMenuVisibility(pinned = false) {
  const [active, setActive] = useState(true);
  const [menuExpanded, setMenuExpanded] = useState(false);

  useEffect(() => {
    let timer = window.setTimeout(() => setActive(false), IDLE_AFTER_MS);
    const wake = () => {
      setActive(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setActive(false), IDLE_AFTER_MS);
    };
    const events: (keyof WindowEventMap)[] = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"];
    events.forEach((name) => window.addEventListener(name, wake, { passive: true }));
    // Leaving the window counts as going still.
    const leave = () => {
      window.clearTimeout(timer);
      setActive(false);
    };
    document.documentElement.addEventListener("mouseleave", leave);
    return () => {
      window.clearTimeout(timer);
      events.forEach((name) => window.removeEventListener(name, wake));
      document.documentElement.removeEventListener("mouseleave", leave);
    };
  }, []);

  const menuVisible = active || pinned || menuExpanded;

  useEffect(() => {
    document.body.classList.toggle("is-idle", !menuVisible);
  }, [menuVisible]);

  return { menuVisible, menuExpanded, setMenuExpanded };
}
