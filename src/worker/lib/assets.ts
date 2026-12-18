// Files under /assets/ (the build's JS, CSS, fonts, WASM; their names carry a hash). The Worker runs first for them
// (`run_worker_first` in wrangler.jsonc) and fetches them from the assets binding. A file that does not exist would
// get the SPA fallback there (`not_found_handling`: index.html with 200); the service worker keeps every 200 for
// good, so a device updating while two versions are live could store HTML under the name of a script and never
// start again. Such an answer becomes a plain 404 here instead.

/** True when `response` is the SPA fallback (HTML) for a path under /assets/, where only build files live. */
export function isSpaFallback(pathname: string, response: Response): boolean {
  if (!pathname.startsWith('/assets/')) return false;
  const type = response.headers.get('Content-Type') ?? '';
  return /^\s*text\/html\b/i.test(type);
}

/** The answer for a missing file: plain text, never cached. */
export function assetNotFound(): Response {
  return new Response('Not found', {
    status: 404,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

/**
 * Serves a request under /assets/ from the assets binding: the asset's own response unchanged, or a 404 for the
 * SPA fallback. The browser may still hold the fallback HTML under the script's name from before and revalidate it
 * (If-None-Match with the ETag of index.html): a 304 for it must become a 404 too. A 304 decides by its
 * Content-Type; one without (HTTP does not require it) is checked by a HEAD without the conditions.
 */
export async function serveAsset(assets: Fetcher, request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  const response = await assets.fetch(request);
  if (response.status === 304 && !response.headers.has('Content-Type')) {
    const check = await assets.fetch(new Request(request.url, { method: 'HEAD' }));
    return isSpaFallback(pathname, check) ? assetNotFound() : response;
  }
  return isSpaFallback(pathname, response) ? assetNotFound() : response;
}
