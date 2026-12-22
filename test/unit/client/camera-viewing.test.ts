// What the app tells the bridge while an admin watches the printer's camera directly (lib/cameraViewing.ts): who it
// is, that the picture still plays, and that it ended.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BridgeError, bridgeApi } from '../../../src/client/api/bridge';
import { createCameraViewing } from '../../../src/client/lib/cameraViewing';

const person = { id: 'user:7', name: 'Mara Beispiel' };

function setup(report: () => Promise<void> = async () => undefined) {
  let n = 0;
  const reports = vi.fn(report);
  const ends = vi.fn(async () => undefined);
  const viewing = createCameraViewing({
    person: () => person,
    report: reports,
    end: ends,
    newId: () => `viewer-${++n}`,
  });
  return { viewing, reports, ends };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('createCameraViewing', () => {
  it('names the person with the ticket and reports every 15 s while the picture plays', async () => {
    const { viewing, reports, ends } = setup();
    expect(viewing.details()).toEqual({ viewer_id: 'viewer-1', person, watching_seconds: 0 });
    expect(reports).not.toHaveBeenCalled();
    viewing.playing();
    viewing.playing();
    expect(reports).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(reports).toHaveBeenCalledTimes(3);
    expect(reports).toHaveBeenLastCalledWith({ viewer_id: 'viewer-1', person, watching_seconds: 30 });

    viewing.stopped();
    viewing.stopped();
    expect(ends.mock.calls).toEqual([[{ viewer_id: 'viewer-1' }]]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reports).toHaveBeenCalledTimes(3);
  });

  it('goes on counting after a short stop (a reconnect, another quality) and starts anew after 60 s', async () => {
    const { viewing } = setup();
    viewing.details();
    viewing.playing();
    await vi.advanceTimersByTimeAsync(15_000);
    viewing.stopped();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(viewing.details()).toEqual({ viewer_id: 'viewer-2', person, watching_seconds: 35 });
    viewing.stopped();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(viewing.details()).toMatchObject({ viewer_id: 'viewer-3', watching_seconds: 0 });
  });

  it('asks a bridge without the route once, and goes on through any other error', async () => {
    const old = setup(async () => {
      throw new BridgeError('http', 'not found', 404);
    });
    old.viewing.details();
    old.viewing.playing();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(old.reports).toHaveBeenCalledTimes(1);
    old.viewing.stopped();
    expect(old.ends).not.toHaveBeenCalled();

    const away = setup(async () => {
      throw new BridgeError('network', 'network');
    });
    away.viewing.details();
    away.viewing.playing();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(away.reports).toHaveBeenCalledTimes(3);
  });
});

describe('the calls to the bridge', () => {
  it('post JSON with the token in the header, and the end outlives the page', async () => {
    const calls: { path: string; body: unknown; keepalive: boolean }[] = [];
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit & { keepalive?: boolean }) => {
      expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${settings.token}`);
      calls.push({
        path: new URL(String(input)).pathname,
        body: JSON.parse(String(init?.body)),
        keepalive: init?.keepalive === true,
      });
      return String(input).endsWith('/ticket')
        ? Response.json({ ticket: 'xyz', expires_at: '2026-12-22T10:00:30Z', expires_in_seconds: 30 })
        : new Response(null, { status: 204 });
    }) as typeof globalThis.fetch;
    const settings = { url: 'https://bridge.example.net', token: 'secret-token-'.padEnd(43, 'x') };
    const details = { viewer_id: 'viewer-1', person, watching_seconds: 0 };
    await bridgeApi.cameraTicket(settings, { fetch, viewing: details });
    await bridgeApi.cameraViewing(settings, details, { fetch });
    await bridgeApi.cameraViewingEnd(settings, { viewer_id: 'viewer-1' }, { fetch });
    expect(calls).toEqual([
      { path: '/api/camera/live/ticket', body: details, keepalive: false },
      { path: '/api/camera/viewing', body: details, keepalive: false },
      { path: '/api/camera/viewing/end', body: { viewer_id: 'viewer-1' }, keepalive: true },
    ]);
  });
});
