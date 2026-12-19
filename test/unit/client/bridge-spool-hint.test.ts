import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bridgeApi } from '../../../src/client/api/bridge';
import { createSpoolHint, SPOOL_HINT_DELAY_MS } from '../../../src/client/lib/bridgeSpoolHint';

const SETTINGS = { url: 'https://bridge.example.net', token: 'test-token-'.padEnd(43, 'x') };

describe('the hint to the bridge that a spool changed', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('tells the bridge once, a moment after the last of several changes, and then refreshes its views', async () => {
    const send = vi.fn(() => Promise.resolve({}));
    const onSent = vi.fn();
    const hint = createSpoolHint({ settings: () => SETTINGS, send, onSent });
    hint.changed();
    await vi.advanceTimersByTimeAsync(SPOOL_HINT_DELAY_MS - 100);
    hint.changed();
    hint.changed();
    await vi.advanceTimersByTimeAsync(SPOOL_HINT_DELAY_MS - 100);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(SETTINGS);
    expect(onSent).toHaveBeenCalledTimes(1);

    // A later change is a call of its own.
    hint.changed();
    await vi.advanceTimersByTimeAsync(SPOOL_HINT_DELAY_MS);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('says nothing without a bridge on this device, and nothing about a bridge that fails', async () => {
    const send = vi.fn(() => Promise.reject(new Error('network')));
    const onSent = vi.fn();
    let settings: typeof SETTINGS | null = null;
    const hint = createSpoolHint({ settings: () => settings, send, onSent });
    hint.changed();
    await vi.advanceTimersByTimeAsync(SPOOL_HINT_DELAY_MS);
    expect(send).not.toHaveBeenCalled();

    // The settings are read when the hint goes out.
    hint.changed();
    settings = SETTINGS;
    await vi.advanceTimersByTimeAsync(SPOOL_HINT_DELAY_MS);
    expect(send).toHaveBeenCalledTimes(1);
    expect(onSent).not.toHaveBeenCalled();
  });
});

describe('the bridge call', () => {
  it('posts to the refresh of the app access with the token and reads no answer', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ configured: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof globalThis.fetch;
    await bridgeApi.refreshSpools(SETTINGS, { fetch, language: 'en' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://bridge.example.net/api/app-access/refresh');
    expect(calls[0]?.init).toMatchObject({ method: 'POST', credentials: 'omit' });
    expect(calls[0]?.init.headers).toMatchObject({ Authorization: `Bearer ${SETTINGS.token}` });
  });
});
