// The repair of a lazy chunk that did not load: told apart by the browsers' messages, and only on proof of a broken
// cache (a dropped request says the same, and a repair would throw away the caches on a bad connection).
import { describe, expect, it, vi } from 'vitest';
import {
  cacheIsBroken,
  chunkUrlOf,
  isChunkLoadError,
  PROBE_TIMEOUT_MS,
  runStartRepair,
  type ChunkProbe,
} from '../../../src/client/lib/startRepair';
import { REPAIR_HOOK } from '../../../src/client/startWatchdog';

const ORIGIN = 'https://app.example.net';
const URL_ = `${ORIGIN}/assets/PrinterPage-x1.js`;
const answer = (type: string) => ({ headers: { get: () => type } });
const JS = answer('text/javascript; charset=utf-8');
const HTML = answer('text/html');

const probe = (cached: ReturnType<typeof answer> | undefined): ChunkProbe => ({
  caches: { match: () => Promise.resolve(cached) },
});

describe('a lazy chunk that did not load', () => {
  it('is told apart by the messages of the browsers and of Vite', () => {
    for (const message of [
      `Failed to fetch dynamically imported module: ${URL_}`,
      `error loading dynamically imported module: ${URL_}`,
      'Importing a module script failed.',
      'Unable to preload CSS for /assets/PrinterPage-x.css',
    ]) {
      expect(isChunkLoadError(new TypeError(message))).toBe(true);
    }
    expect(isChunkLoadError(Object.assign(new Error('x'), { name: 'ChunkLoadError' }))).toBe(true);
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError('Failed to fetch dynamically imported module')).toBe(false);
  });

  it('names its URL as Chrome and Firefox say it, of this origin only; Safari names none', () => {
    expect(chunkUrlOf(new TypeError(`Failed to fetch dynamically imported module: ${URL_}`), ORIGIN)).toBe(
      URL_,
    );
    expect(chunkUrlOf(new TypeError(`error loading dynamically imported module: ${URL_}`), ORIGIN)).toBe(
      URL_,
    );
    expect(chunkUrlOf(new TypeError('Importing a module script failed.'), ORIGIN)).toBeNull();
    expect(
      chunkUrlOf(
        new TypeError('Failed to fetch dynamically imported module: https://cdn.example.org/x.js'),
        ORIGIN,
      ),
    ).toBeNull();
  });

  it('the cache holds something other than JavaScript under its name: broken', async () => {
    expect(await cacheIsBroken(URL_, probe(HTML))).toBe(true);
  });

  it('nothing else is proof: JavaScript in the cache, nothing cached, no Cache Storage, a failing lookup', async () => {
    expect(await cacheIsBroken(URL_, probe(JS))).toBe(false);
    expect(await cacheIsBroken(URL_, probe(undefined))).toBe(false);
    expect(await cacheIsBroken(URL_, {})).toBe(false);
    expect(
      await cacheIsBroken(URL_, { caches: { match: () => Promise.reject(new Error('SecurityError')) } }),
    ).toBe(false);
  });

  it('a lookup that hangs counts as no proof after PROBE_TIMEOUT_MS', async () => {
    vi.useFakeTimers();
    try {
      const verdict = cacheIsBroken(URL_, { caches: { match: () => new Promise(() => undefined) } });
      await vi.advanceTimersByTimeAsync(PROBE_TIMEOUT_MS);
      expect(await verdict).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks the watchdog’s hook; without one (the dev server) nothing happens', () => {
    const hook = vi.fn(() => true);
    expect(runStartRepair({ [REPAIR_HOOK]: hook })).toBe(true);
    expect(runStartRepair({ [REPAIR_HOOK]: () => false })).toBe(false);
    expect(runStartRepair({})).toBe(false);
  });
});
