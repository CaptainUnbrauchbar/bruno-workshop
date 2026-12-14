// Horizontal swipe between neighbouring tabs on touch screens: the decision, pure and testable without a DOM.
// `useSwipeTabs` (lib/useSwipeTabs.ts) wires it to the touch events of the document.

/** Shortest horizontal distance in CSS pixels that counts as a swipe. */
export const SWIPE_MIN_DISTANCE = 60;
/** The swipe must be clearly horizontal: |dx| at least this many times |dy|. */
export const SWIPE_MIN_RATIO = 2;
/** A slower movement is a drag or reading, not a swipe. */
export const SWIPE_MAX_MS = 800;
/** Touches starting this close to the left or right screen edge belong to the system's back gesture. */
export const SWIPE_EDGE = 24;

/**
 * Which way a finished touch moves through the tabs: `1` = to the next tab (swipe to the left), `-1` = to the
 * previous one (swipe to the right), `0` = no swipe.
 */
export function swipeStep({ dx, dy, ms }: { dx: number; dy: number; ms: number }): -1 | 0 | 1 {
  if (ms > SWIPE_MAX_MS) return 0;
  if (Math.abs(dx) < SWIPE_MIN_DISTANCE) return 0;
  if (Math.abs(dx) < SWIPE_MIN_RATIO * Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}

/** True when a touch starts in the edge zone of the screen (left or right). */
export function startsAtEdge(x: number, width: number): boolean {
  return x < SWIPE_EDGE || x > width - SWIPE_EDGE;
}

/** The tab to go to, or `null` when there is none (first/last tab, unknown current tab). */
export function neighbourTab<T>(tabs: readonly T[], current: number, step: -1 | 0 | 1): T | null {
  if (step === 0 || current < 0 || current >= tabs.length) return null;
  return tabs[current + step] ?? null;
}
