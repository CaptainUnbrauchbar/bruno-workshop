// The start watchdog's repair (startWatchdog.ts, REPAIR_HOOK) for a page that started but could not load a lazy
// chunk: a route's page (the job form, the printer view, the inventory) that a broken cache serves as HTML lands on
// the route's error page, and reloading would only load the same broken cache again.
//
// A failed dynamic import says the same for a broken cache and for a dropped request on a weak signal ("Failed to
// fetch dynamically imported module: <url>"), and a repair throws the caches away – the only copy of the app on a
// bad connection. So the error page repairs by itself only when the chunk's URL proves the cache broken
// (`cacheIsBroken`): Cache Storage holds something that is not JavaScript under the chunk's name. Nothing else is
// proof: a dropped request may recover a moment later, and the browser's HTTP cache is not what a repair clears;
// without proof the plain reload fetches the chunk again. Safari names no URL: no repair by itself, only by the
// button. DOM-free: window and Cache Storage come in.

import { REPAIR_HOOK } from '../startWatchdog';

// What the browsers say when a dynamic import fails: Chrome/Edge, Firefox, Safari; Vite's own for a chunk's CSS.
const CHUNK_LOAD_ERROR =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

/** Whether an error of a route is a lazy chunk that did not load. */
export function isChunkLoadError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'ChunkLoadError' || CHUNK_LOAD_ERROR.test(error.message));
}

/** The chunk's address in the error (Chrome and Firefox name it, Safari does not), if it is one of `origin`. */
export function chunkUrlOf(error: unknown, origin: string): string | null {
  if (!(error instanceof Error)) return null;
  const url = /https?:\/\/[^\s'"]+/.exec(error.message)?.[0];
  return url !== undefined && url.startsWith(`${origin}/`) ? url : null;
}

/** The parts of a response this needs. */
interface Answer {
  headers: { get(name: string): string | null };
}

export interface ChunkProbe {
  caches?: { match(url: string): Promise<Answer | undefined> };
}

/** How long the Cache Storage lookup may take; after that it counts as no proof (the button reloads). */
export const PROBE_TIMEOUT_MS = 4_000;

const isJavaScript = (answer: Answer): boolean =>
  /javascript|ecmascript/i.test(answer.headers.get('content-type') ?? '');

/**
 * Whether the chunk at `url` failed because of a broken cache: Cache Storage holds a response under its name that is
 * not JavaScript. No such response, no Cache Storage, an error or a lookup slower than PROBE_TIMEOUT_MS: no proof.
 */
export async function cacheIsBroken(url: string, probe: ChunkProbe): Promise<boolean> {
  const lookup = probe.caches?.match(url);
  if (!lookup) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), PROBE_TIMEOUT_MS);
  });
  try {
    const cached = await Promise.race([lookup, timeout]);
    return cached !== undefined && !isJavaScript(cached);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Asks the watchdog to repair: `true` when it does (it reloads by itself), `false` when there is no watchdog (the
 * dev server) or its guard forbids it (a repair within the last 10 minutes, offline).
 */
export function runStartRepair(win: object): boolean {
  const hook = (win as Record<string, unknown>)[REPAIR_HOOK];
  return typeof hook === 'function' ? (hook as () => unknown)() === true : false;
}
