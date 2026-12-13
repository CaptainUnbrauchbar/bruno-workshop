import { exports } from 'cloudflare:workers';

/** Request an den Worker unter Test. `body` wird als JSON gesendet. */
export async function api(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  let body: string | undefined;
  if (init.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(init.body);
  }
  return exports.default.fetch(
    new Request(`http://localhost${path}`, { method: init.method ?? 'GET', headers, body }),
  );
}

export async function json<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}
