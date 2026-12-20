// The start watchdog's repair (startWatchdog.ts, REPAIR_HOOK) for a page that started but could not load a lazy
// chunk: a route's page (the job form, the printer view, the inventory) that a broken cache serves as HTML lands on
// the route's error page, and reloading would only load the same broken cache again. DOM-free: the window comes in.

import { REPAIR_HOOK } from '../startWatchdog';

// What the browsers say when a dynamic import fails: Chrome/Edge, Firefox, Safari; Vite's own for a chunk's CSS.
const CHUNK_LOAD_ERROR =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

/** Whether an error of a route is a lazy chunk that did not load. */
export function isChunkLoadError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'ChunkLoadError' || CHUNK_LOAD_ERROR.test(error.message));
}

/**
 * Asks the watchdog to repair: `true` when it does (it reloads by itself), `false` when there is no watchdog (the
 * dev server) or its guard forbids it (a repair within the last 10 minutes, offline).
 */
export function runStartRepair(win: object): boolean {
  const hook = (win as Record<string, unknown>)[REPAIR_HOOK];
  return typeof hook === 'function' ? (hook as () => unknown)() === true : false;
}
