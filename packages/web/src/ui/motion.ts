import type { MouseEvent } from "react";
import { flushSync } from "react-dom";
import { useLocation, useNavigate } from "react-router";

/** "next" and "back" whip the page across between tabs, up and down beside the desktop navigation. "match" turns the photo card of one screen into the card of the other. */
export type Move = "next" | "back" | "match";

/** True when the person asked their device for less motion. */
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

let moving: ViewTransition | undefined;
/** The page change the browser has not made yet: it captures the old screen first. */
let pending: (() => void) | undefined;

if (typeof window !== "undefined") {
  // A tap ends the motion and makes a page change that still waits, so the last tap always wins.
  const settle = () => {
    moving?.skipTransition();
    pending?.();
  };
  window.addEventListener("pointerdown", settle, true);
  window.addEventListener("click", settle, true); // a keyboard or a screen reader clicks without a pointer
  // The browser sends no taps to a page in motion. A tap on the navigation still changes the tab.
  window.addEventListener("click", (e) => {
    if (e.target === document.documentElement) document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(".dock a, .side a")?.click();
  });
}

const PARTS = ["block", "title", "net"];
const release = () => document.querySelectorAll<HTMLElement>("[data-part]").forEach((el) => el.style.removeProperty("view-transition-name"));

/** Names the parts two screens share, so the browser carries each one across. Returns the names it found. */
function name(parts: string[], end: "from" | "to", runId?: string, cards: string[] = []) {
  const scope = (runId && document.querySelector(`[data-run="${runId}"]`)) || cards.map((path) => document.querySelector(`[data-card="${path}"]`)).find(Boolean) || document.querySelector("main");
  return parts.filter((part) => {
    const el = scope?.querySelector<HTMLElement>(`[data-part="${part}"]`);
    if (!el) return false;
    el.style.setProperty("view-transition-name", part);
    if (part === "block") document.documentElement.style.setProperty(`--corner-${end}`, getComputedStyle(el).borderRadius);
    return true;
  });
}

export function useGo() {
  const navigate = useNavigate();
  const { pathname } = useLocation();

  const go = (to: string, move: Move) => {
    const change = () => {
      pending = undefined;
      flushSync(() => navigate(to));
    };
    if (!("startViewTransition" in document)) return change();
    const root = document.documentElement;
    const runId = `${to} ${pathname}`.match(/0x[0-9a-f]{64}/i)?.[0];
    release();
    const parts = move === "match" && !calm() ? name(PARTS, "from", runId, [to, pathname]) : [];
    root.dataset.move = calm() ? "fade" : move;
    pending = change;
    const transition = document.startViewTransition(() => {
      if (pending !== change) return; // a newer tap made this change, or replaced it
      change();
      name(parts, "to", runId, [to, pathname]);
    });
    moving = transition;
    transition.ready.catch(() => {}); // ended early by a tap; the page still changed
    transition.finished.finally(() => {
      if (moving !== transition) return;
      moving = undefined;
      delete root.dataset.move;
      release();
    });
  };

  /** For a link's onClick. New tabs keep working, and a keyboard changes the page at once. */
  const link = (to: string, move: Move) => (e: MouseEvent) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !e.detail) return;
    e.preventDefault();
    go(to, move);
  };

  return { go, link };
}
