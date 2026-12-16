import { describe, expect, it } from 'vitest';
import {
  BRIDGE_TOKEN_MIN,
  bridgeSettingsChangedElsewhere,
  bridgeSettingsRevision,
  checkBridgeToken,
  forgetBridgeSettings,
  loadBridgeSettings,
  parseBridgeUrl,
  saveBridgeSettings,
  subscribeBridgeSettings,
  type SettingsStore,
} from '../../../src/client/lib/bridge';

const APP = 'https://queue.example.org';
const TOKEN = 'x'.repeat(BRIDGE_TOKEN_MIN);

function memoryStore(initial: Record<string, string> = {}): SettingsStore & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => void (data[key] = value),
    removeItem: (key) => void delete data[key],
  };
}

describe('bridge address', () => {
  it('accepts https and drops a trailing slash', () => {
    expect(parseBridgeUrl(' https://bridge.example.net/ ', APP)).toEqual({
      ok: true,
      url: 'https://bridge.example.net',
    });
  });

  it('keeps a port and a path prefix', () => {
    expect(parseBridgeUrl('https://bridge.example.net:8443/printer/', APP)).toEqual({
      ok: true,
      url: 'https://bridge.example.net:8443/printer',
    });
  });

  it('allows plain http for this machine only', () => {
    expect(parseBridgeUrl('http://localhost:8787', APP)).toEqual({ ok: true, url: 'http://localhost:8787' });
    expect(parseBridgeUrl('http://127.0.0.1:8787', APP)).toEqual({ ok: true, url: 'http://127.0.0.1:8787' });
    expect(parseBridgeUrl('http://[::1]:8787', APP)).toEqual({ ok: true, url: 'http://[::1]:8787' });
    expect(parseBridgeUrl('http://bridge.example.net', APP)).toEqual({ ok: false, error: 'scheme' });
    expect(parseBridgeUrl('http://192.168.1.20:8787', APP)).toEqual({ ok: false, error: 'scheme' });
  });

  it('refuses everything else', () => {
    expect(parseBridgeUrl('   ', APP)).toEqual({ ok: false, error: 'empty' });
    expect(parseBridgeUrl('bridge.example.net', APP)).toEqual({ ok: false, error: 'invalid' });
    expect(parseBridgeUrl('ftp://bridge.example.net', APP)).toEqual({ ok: false, error: 'scheme' });
    expect(parseBridgeUrl('https://user:secret@bridge.example.net', APP)).toEqual({
      ok: false,
      error: 'credentials',
    });
    expect(parseBridgeUrl('https://bridge.example.net/?token=1', APP)).toEqual({ ok: false, error: 'query' });
    expect(parseBridgeUrl('https://bridge.example.net/#x', APP)).toEqual({ ok: false, error: 'query' });
    expect(parseBridgeUrl('https://bridge.example.net?', APP)).toEqual({ ok: false, error: 'query' });
  });

  it('refuses the address of the app itself, so the token never reaches the Worker', () => {
    expect(parseBridgeUrl('https://queue.example.org/', APP)).toEqual({ ok: false, error: 'same_origin' });
    expect(parseBridgeUrl('https://QUEUE.example.org:443/bridge', APP)).toEqual({
      ok: false,
      error: 'same_origin',
    });
  });
});

describe('bridge token', () => {
  it('takes a token of the length the bridge requires, trimmed', () => {
    expect(checkBridgeToken(`  ${TOKEN}\n`)).toEqual({ ok: true, token: TOKEN });
  });

  it('refuses empty, short and broken tokens', () => {
    expect(checkBridgeToken('')).toEqual({ ok: false, error: 'empty' });
    expect(checkBridgeToken('x'.repeat(BRIDGE_TOKEN_MIN - 1))).toEqual({ ok: false, error: 'short' });
    expect(checkBridgeToken(`${TOKEN} ${TOKEN}`)).toEqual({ ok: false, error: 'spaces' });
  });
});

describe('bridge settings on the device', () => {
  const settings = { url: 'https://bridge.example.net', token: TOKEN };

  it('keeps address and token for the admin who saved them', () => {
    const store = memoryStore();
    expect(saveBridgeSettings(1, settings, store)).toBe(true);
    expect(loadBridgeSettings(1, store)).toEqual(settings);
  });

  it('does not hand them to another account on the same device', () => {
    const store = memoryStore();
    saveBridgeSettings(1, settings, store);
    expect(loadBridgeSettings(2, store)).toBeNull();
  });

  it('forgets them (button and sign-out)', () => {
    const store = memoryStore();
    saveBridgeSettings(1, settings, store);
    forgetBridgeSettings(store);
    expect(store.data).toEqual({});
    expect(loadBridgeSettings(1, store)).toBeNull();
  });

  it('ignores broken or foreign content', () => {
    expect(loadBridgeSettings(1, memoryStore({ bridge: '{not json' }))).toBeNull();
    expect(
      loadBridgeSettings(1, memoryStore({ bridge: '{"user_id":"1","url":"x","token":"y"}' })),
    ).toBeNull();
    expect(loadBridgeSettings(1, null)).toBeNull();
  });

  it('reports a store that cannot write', () => {
    const full: SettingsStore = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    };
    expect(saveBridgeSettings(1, settings, full)).toBe(false);
    expect(saveBridgeSettings(1, settings, null)).toBe(false);
  });

  it('tells the subscribers about every change, also from another tab', () => {
    const store = memoryStore();
    const seen: number[] = [];
    const unsubscribe = subscribeBridgeSettings(() => seen.push(bridgeSettingsRevision()));
    saveBridgeSettings(1, settings, store);
    forgetBridgeSettings(store);
    bridgeSettingsChangedElsewhere('bridge');
    bridgeSettingsChangedElsewhere('language');
    unsubscribe();
    saveBridgeSettings(1, settings, store);
    expect(seen).toHaveLength(3);
    expect(new Set(seen).size).toBe(3);
  });
});
