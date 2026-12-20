// The repair of a lazy chunk that did not load: told apart by the browsers' messages, and only on proof of a broken
// cache (a dropped request says the same, and a repair would throw away the caches on a bad connection).
import { describe, expect, it, vi } from 'vitest';
import {
  cacheIsBroken,
  chunkUrlOf,
  isChunkLoadError,
  runStartRepair,
  type ChunkProbe,
} from '../../../src/client/lib/startRepair';
import { REPAIR_HOOK } from '../../../src/client/startWatchdog';

const ORIGIN = 'https://app.example.net';
const URL_ = `${ORIGIN}/assets/PrinterPage-x1.js`;
const answer = (type: string, ok = true) => ({ ok, headers: { get: () => type } });
const JS = answer('text/javascript; charset=utf-8');
const HTML = answer('text/html');

function probe(
  cached: ReturnType<typeof answer> | undefined,
  server: ReturnType<typeof answer> | Error,
): ChunkProbe {
  return {
    caches: { match: () => Promise.resolve(cached) },
    fetch: vi.fn(() => (server instanceof Error ? Promise.reject(server) : Promise.resolve(server))),
  };
}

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
    expect(await cacheIsBroken(URL_, probe(HTML, new TypeError('Failed to fetch')))).toBe(true);
  });

  it('a network error proves nothing: no repair, cached or not', async () => {
    expect(await cacheIsBroken(URL_, probe(undefined, new TypeError('Failed to fetch')))).toBe(false);
    expect(await cacheIsBroken(URL_, probe(JS, new TypeError('Failed to fetch')))).toBe(false);
  });

  it('the server sends JavaScript now: what the page got was broken', async () => {
    const check = probe(undefined, JS);
    expect(await cacheIsBroken(URL_, check)).toBe(true);
    expect(check.fetch).toHaveBeenCalledWith(URL_, { cache: 'no-store' });
    // The server answers with an error or with HTML (a deploy without the chunk): no proof.
    expect(await cacheIsBroken(URL_, probe(undefined, answer('text/javascript', false)))).toBe(false);
    expect(await cacheIsBroken(URL_, probe(undefined, HTML))).toBe(false);
  });

  it('without Cache Storage it asks the server', async () => {
    expect(await cacheIsBroken(URL_, { fetch: () => Promise.resolve(JS) })).toBe(true);
  });

  it('asks the watchdog’s hook; without one (the dev server) nothing happens', () => {
    const hook = vi.fn(() => true);
    expect(runStartRepair({ [REPAIR_HOOK]: hook })).toBe(true);
    expect(runStartRepair({ [REPAIR_HOOK]: () => false })).toBe(false);
    expect(runStartRepair({})).toBe(false);
  });
});
