// Chrome asks the user before a page may call the local network. Without the permission a call to the bridge fails
// like one to a bridge that is away ("Failed to fetch"), or waits for the prompt until the time-out: only the state of
// the permission tells them apart.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BridgeError,
  bridgeApi,
  bridgeBlobRequest,
  bridgeStatus,
  describeBridgeError,
  retryBridgeRead,
} from '../../../src/client/api/bridge';
import { localNetworkBlock } from '../../../src/client/lib/localNetwork';
import { navPrinter, statusFromPrinter } from '../../../src/client/lib/printer';
import { DE, EN } from './messages';

const SETTINGS = { url: 'https://bridge.example.net', token: 'test-token-'.padEnd(43, 'x') };
const APP = 'https://queue.example.org';

/** A browser that knows these permission names; any other name throws, as browsers do. */
function browser(states: Record<string, string>, hostname = 'queue.example.org') {
  const asked: string[] = [];
  vi.stubGlobal('location', { hostname });
  vi.stubGlobal('navigator', {
    permissions: {
      query: ({ name }: { name: string }) => {
        asked.push(name);
        return name in states
          ? Promise.resolve({ state: states[name] })
          : Promise.reject(new TypeError(`'${name}' is not a valid enum value`));
      },
    },
  });
  return asked;
}
afterEach(() => vi.unstubAllGlobals());

const dropped = (() => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch;
const hanging = ((_url: string, init: RequestInit) =>
  new Promise((_, reject) =>
    init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))),
  )) as unknown as typeof fetch;
const failure = (call: Promise<unknown>) =>
  call.then(
    () => Promise.reject(new Error('expected the call to fail')),
    (error: unknown) => error as BridgeError,
  );

describe('the local network permission', () => {
  it.each([
    [{ 'local-network': 'denied' }, 'denied'],
    [{ 'local-network': 'prompt' }, 'prompt'],
    [{ 'local-network': 'granted' }, null],
    [{ 'local-network-access': 'denied' }, 'denied'],
    [{ 'local-network': 'granted', 'local-network-access': 'denied' }, null],
    [{}, null],
  ])('%o is %s', async (states, expected) => {
    browser(states);
    expect(await localNetworkBlock(SETTINGS.url)).toBe(expected);
  });

  it('is the one for this computer when the bridge runs on it', async () => {
    browser({ 'local-network': 'denied', 'loopback-network': 'prompt' });
    expect(await localNetworkBlock('http://localhost:8080')).toBe('prompt');
    expect(await localNetworkBlock('http://127.0.0.1:8080')).toBe('prompt');
  });

  it('does not matter for an app that runs on this computer itself, or without the browser’s API', async () => {
    const asked = browser({ 'local-network': 'prompt' }, 'localhost');
    expect(await localNetworkBlock(SETTINGS.url)).toBeNull();
    expect(asked).toEqual([]);
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('location', { hostname: 'queue.example.org' });
    expect(await localNetworkBlock(SETTINGS.url)).toBeNull();
  });
});

describe('a call to the bridge that fails', () => {
  it('says that the browser blocks the local network', async () => {
    browser({ 'local-network': 'denied' });
    for (const call of [
      bridgeApi.health(SETTINGS, { fetch: dropped }),
      bridgeBlobRequest(SETTINGS, '/x', { fetch: dropped }),
    ])
      expect(await failure(call)).toMatchObject({ kind: 'network', localNetwork: 'denied' });
  });

  it('says that the browser still waits for the answer to its prompt', async () => {
    browser({ 'local-network': 'prompt' });
    const error = await failure(bridgeApi.health(SETTINGS, { fetch: hanging, timeoutMs: 5 }));
    expect(error).toMatchObject({ kind: 'timeout', localNetwork: 'prompt' });
  });

  it('stays an unreachable bridge when the permission is there', async () => {
    browser({ 'local-network': 'granted' });
    expect(await failure(bridgeApi.health(SETTINGS, { fetch: dropped }))).toMatchObject({
      kind: 'network',
      localNetwork: null,
    });
  });

  it('asks for the permission only when a call failed without an answer', async () => {
    const asked = browser({ 'local-network': 'denied' });
    const refused = (() => Promise.resolve(new Response('{}', { status: 500 }))) as unknown as typeof fetch;
    expect(await failure(bridgeApi.health(SETTINGS, { fetch: refused }))).toMatchObject({
      localNetwork: null,
    });
    expect(asked).toEqual([]);
  });
});

describe('what the app says then', () => {
  const blocked = (kind: 'network' | 'timeout', state: 'prompt' | 'denied') =>
    new BridgeError(kind, kind, 0, '', [], null, null, state);

  it.each([
    ['en', EN],
    ['de', DE],
  ])('names the permission and what to do (%s)', (_lang, t) => {
    const denied = describeBridgeError(blocked('network', 'denied'), t, APP);
    expect(denied).toEqual({
      title: t.bridge.errors.localNetworkDenied,
      hints: [t.bridge.hints.allowInSettings],
    });
    const prompt = describeBridgeError(blocked('timeout', 'prompt'), t, APP);
    expect(prompt.title).toBe(t.bridge.errors.localNetworkPrompt);
    // The permission may be missing and the VPN off as well: the browser asks only once it finds the bridge.
    expect(prompt.hints).toEqual([
      t.bridge.hints.allowInPrompt,
      t.bridge.hints.network,
      t.bridge.hints.running,
    ]);
  });

  it('is a status of its own, as loud as an unreachable bridge', () => {
    for (const error of [blocked('network', 'denied'), blocked('timeout', 'prompt')]) {
      expect(bridgeStatus(true, undefined, error)).toBe('blocked');
      expect(statusFromPrinter(true, undefined, error)).toBe('blocked');
    }
    expect(EN.bridge.status.blocked).toBe('Not allowed');
    expect(DE.bridge.status.blocked).toBe('Nicht erlaubt');
    expect(navPrinter('blocked', undefined, EN, 'en')).toMatchObject({
      light: { tone: 'bad' },
      notable: true,
    });
  });

  it('is not tried again at once while the browser blocks it', () => {
    expect(retryBridgeRead(0, blocked('network', 'denied'))).toBe(false);
    expect(retryBridgeRead(0, blocked('network', 'prompt'))).toBe(true);
  });
});
