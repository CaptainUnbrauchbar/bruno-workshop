// The /assets/* route of the Worker (src/worker/lib/assets.ts) with a stand-in for the assets binding: the test
// pool serves no build, so `ASSETS` answers like Workers Static Assets with `not_found_handling` would.
import { describe, expect, it } from 'vitest';
import { call } from './helpers';

const SCRIPT = '/assets/index-AAAAAAAA.js';

const assets = {
  fetch: (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const respond = (text: string, type: string) =>
      Promise.resolve(
        new Response(request.method === 'HEAD' ? null : text, { headers: { 'Content-Type': type } }),
      );
    if (new URL(request.url).pathname === SCRIPT)
      return respond('export {}', 'application/javascript; charset=utf-8');
    // The SPA fallback: index.html with 200 for every path that does not exist.
    return respond('<!doctype html>', 'text/html; charset=utf-8');
  },
} as unknown as Fetcher;

describe('/assets/*', () => {
  it('passes an existing file through, without sign-in', async () => {
    const res = await call(SCRIPT, { env: { ASSETS: assets } });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toMatch(/^application\/javascript/);
    expect(await res.text()).toBe('export {}');
  });

  it('answers 404 with no-store instead of the SPA fallback', async () => {
    for (const method of ['GET', 'HEAD']) {
      const res = await call('/assets/index-BBBBBBBB.js', { method, env: { ASSETS: assets } });
      expect(res.status, method).toBe(404);
      expect(res.headers.get('Cache-Control'), method).toBe('no-store');
      expect(res.headers.get('Content-Type'), method).toMatch(/^text\/plain/);
    }
  });

  it('leaves the API alone', async () => {
    const res = await call('/api/does-not-exist', { env: { ASSETS: assets } });
    expect(res.status).toBe(401);
    const auth = await call('/api/auth/me', { env: { ASSETS: assets } });
    expect(auth.status).toBe(200);
    expect(auth.headers.get('Content-Type')).toMatch(/^application\/json/);
  });
});
