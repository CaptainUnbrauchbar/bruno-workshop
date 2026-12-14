// Shared helpers of the services.

/** ISO-8601 UTC without milliseconds, e.g. 2026-12-12T14:03:00Z. */
export function nowIso(date = new Date()): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Add seconds to a point in time and return it as an ISO string. */
export function isoPlusSeconds(date: Date, seconds: number): string {
  return nowIso(new Date(date.getTime() + seconds * 1000));
}

/** Reads JSON from the DB; unusable data yields the fallback instead of breaking the whole list. */
export function parseJson(text: string | null | undefined): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
