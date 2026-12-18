import { describe, expect, it } from 'vitest';
import { isSpaFallback, serveAsset } from '../../src/worker/lib/assets';

const html = () =>
  new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
const script = () =>
  new Response('export {}', { headers: { 'Content-Type': 'application/javascript; charset=utf-8' } });

/** A stand-in for the assets binding: answers every request with `answer`, records the requests. */
function fakeAssets(answer: (request: Request) => Response) {
  const requests: Request[] = [];
  const assets = {
    fetch: (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      requests.push(request);
      return Promise.resolve(answer(request));
    },
  } as unknown as Fetcher;
  return { assets, requests };
}

describe('isSpaFallback', () => {
  it('recognises HTML under /assets/', () => {
    expect(isSpaFallback('/assets/index-AAAAAAAA.js', html())).toBe(true);
    expect(
      isSpaFallback('/assets/x.css', new Response('', { headers: { 'Content-Type': 'TEXT/HTML' } })),
    ).toBe(true);
  });

  it('lets real assets through', () => {
    expect(isSpaFallback('/assets/index-AAAAAAAA.js', script())).toBe(false);
    expect(
      isSpaFallback(
        '/assets/inter-latin-wght-normal-x.woff2',
        new Response('', { headers: { 'Content-Type': 'font/woff2' } }),
      ),
    ).toBe(false);
    expect(isSpaFallback('/assets/no-type.bin', new Response(''))).toBe(false);
  });

  it('only applies to /assets/', () => {
    expect(isSpaFallback('/', html())).toBe(false);
    expect(isSpaFallback('/job/new', html())).toBe(false);
    expect(isSpaFallback('/assetsx/a.js', html())).toBe(false);
  });
});

describe('serveAsset', () => {
  const url = 'https://app.test/assets/index-AAAAAAAA.js';

  it('passes an existing asset through unchanged', async () => {
    const original = script();
    const { assets } = fakeAssets(() => original);
    expect(await serveAsset(assets, new Request(url))).toBe(original);
  });

  it('turns the SPA fallback into a 404 that is never cached', async () => {
    const { assets } = fakeAssets(() => html());
    const res = await serveAsset(assets, new Request(url));
    expect(res.status).toBe(404);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('Content-Type')).toMatch(/^text\/plain/);
  });

  it('decides a 304 by its type', async () => {
    const { assets, requests } = fakeAssets(
      () => new Response(null, { status: 304, headers: { 'Content-Type': 'text/html; charset=utf-8' } }),
    );
    const res = await serveAsset(assets, new Request(url, { headers: { 'If-None-Match': '"index"' } }));
    expect(res.status).toBe(404);
    expect(requests).toHaveLength(1);
  });

  it('checks a 304 without a type with a HEAD without conditions', async () => {
    const { assets, requests } = fakeAssets((request) =>
      request.headers.has('If-None-Match') ? new Response(null, { status: 304 }) : script(),
    );
    const res = await serveAsset(assets, new Request(url, { headers: { 'If-None-Match': '"abc"' } }));
    expect(res.status).toBe(304);
    expect(requests).toHaveLength(2);
    expect(requests[1]?.method).toBe('HEAD');
    expect(requests[1]?.headers.has('If-None-Match')).toBe(false);
  });

  it('turns a 304 for the fallback into a 404', async () => {
    const { assets } = fakeAssets((request) =>
      request.headers.has('If-None-Match') ? new Response(null, { status: 304 }) : html(),
    );
    const res = await serveAsset(assets, new Request(url, { headers: { 'If-None-Match': '"index"' } }));
    expect(res.status).toBe(404);
  });
});
