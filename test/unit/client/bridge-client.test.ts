import { describe, expect, it } from 'vitest';
import {
  BridgeError,
  bridgeApi,
  bridgeRequest,
  bridgeStatus,
  describeBridgeError,
  isBridgeErrorResponse,
  isBridgeHealth,
} from '../../../src/client/api/bridge';
import { BridgeErrorResponseSchema, BridgeHealthSchema } from '../../../src/shared/bridge';
import { DE, EN } from './messages';

const TOKEN = 'test-token-'.padEnd(43, 'x');
const SETTINGS = { url: 'https://bridge.example.net', token: TOKEN };
const APP = 'https://queue.example.org';
const HEALTH = { status: 'ok', version: '0.1.0', mock_hardware: true };

interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(answer: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const call = { url: String(input), init };
    calls.push(call);
    return answer(call);
  }) as typeof fetch;
  return { fn, calls };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const bridgeError = (code: string, message: string) => ({ error: { code, message } });

async function failure(promise: Promise<unknown>): Promise<BridgeError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof BridgeError) return error;
    throw error;
  }
  throw new Error('expected the call to fail');
}

describe('bridge client', () => {
  it('calls the bridge directly with the token, the language and without cookies', async () => {
    const fetch = fakeFetch(() => json(200, HEALTH));
    const health = await bridgeApi.health(SETTINGS, { fetch: fetch.fn, language: 'de' });
    expect(health).toEqual(HEALTH);
    expect(fetch.calls).toHaveLength(1);
    const { url, init } = fetch.calls[0]!;
    expect(url).toBe('https://bridge.example.net/api/health');
    expect(init).toMatchObject({
      method: 'GET',
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    expect(init.headers).toMatchObject({
      Authorization: `Bearer ${TOKEN}`,
      'Accept-Language': 'de',
      Accept: 'application/json',
    });
  });

  it('keeps a path prefix of the address', async () => {
    const fetch = fakeFetch(() => json(200, HEALTH));
    await bridgeApi.health({ ...SETTINGS, url: 'https://bridge.example.net/printer' }, { fetch: fetch.fn });
    expect(fetch.calls[0]?.url).toBe('https://bridge.example.net/printer/api/health');
  });

  it('sends a JSON body', async () => {
    const fetch = fakeFetch(() => new Response(null, { status: 204 }));
    await bridgeRequest(SETTINGS, '/api/something', { method: 'POST', body: { a: 1 }, fetch: fetch.fn });
    expect(fetch.calls[0]?.init.body).toBe('{"a":1}');
    expect(fetch.calls[0]?.init.headers).toMatchObject({ 'Content-Type': 'application/json' });
  });

  it('maps a refused token to `unauthorized` with the message of the bridge', async () => {
    const fetch = fakeFetch(() => json(401, bridgeError('unauthorized', 'Der Token ist ungültig.')));
    const error = await failure(bridgeApi.health(SETTINGS, { fetch: fetch.fn }));
    expect(error).toMatchObject({ kind: 'unauthorized', status: 401, code: 'unauthorized' });
    expect(error.message).toBe('Der Token ist ungültig.');
  });

  it('maps 403 to `forbidden`', async () => {
    const fetch = fakeFetch(() => json(403, bridgeError('forbidden', 'Not for this kind of token.')));
    expect(await failure(bridgeApi.health(SETTINGS, { fetch: fetch.fn }))).toMatchObject({
      kind: 'forbidden',
      status: 403,
    });
  });

  it('keeps other errors of the bridge with code and details', async () => {
    const body = {
      error: {
        code: 'validation_error',
        message: 'Check the fields.',
        details: [{ path: 'a', message: 'bad' }],
      },
    };
    const fetch = fakeFetch(() => json(400, body));
    expect(await failure(bridgeRequest(SETTINGS, '/api/x', { fetch: fetch.fn }))).toMatchObject({
      kind: 'http',
      status: 400,
      code: 'validation_error',
      message: 'Check the fields.',
      details: [{ path: 'a', message: 'bad' }],
    });
  });

  it('calls an answer without the error body of the bridge an invalid response', async () => {
    const fetch = fakeFetch(() => new Response('<html>Bad gateway</html>', { status: 502 }));
    expect(await failure(bridgeApi.health(SETTINGS, { fetch: fetch.fn }))).toMatchObject({
      kind: 'invalid_response',
      status: 502,
    });
  });

  it('checks the shape of a successful answer', async () => {
    const fetch = fakeFetch(() => json(200, { hello: 'world' }));
    expect(await failure(bridgeApi.health(SETTINGS, { fetch: fetch.fn }))).toMatchObject({
      kind: 'invalid_response',
    });
  });

  it('reports a failed fetch (offline, CORS, certificate) as `network`', async () => {
    const fetch = fakeFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(await failure(bridgeApi.health(SETTINGS, { fetch: fetch.fn }))).toMatchObject({ kind: 'network' });
  });

  it('gives up after the time limit', async () => {
    const fetch = fakeFetch(
      ({ init }) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    expect(await failure(bridgeApi.health(SETTINGS, { fetch: fetch.fn, timeoutMs: 10 }))).toMatchObject({
      kind: 'timeout',
    });
  });

  it('passes an abort of the caller on as it is', async () => {
    const fetch = fakeFetch(
      ({ init }) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    const controller = new AbortController();
    const call = bridgeApi.health(SETTINGS, { fetch: fetch.fn, signal: controller.signal });
    controller.abort();
    await expect(call).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('never puts the token into an error', async () => {
    const answers = [
      () => json(401, bridgeError('unauthorized', 'Invalid token.')),
      () => new Response('nope', { status: 500 }),
      () => {
        throw new TypeError('Failed to fetch');
      },
    ];
    for (const answer of answers) {
      const error = await failure(bridgeApi.health(SETTINGS, { fetch: fakeFetch(answer).fn }));
      expect(JSON.stringify({ ...error, message: error.message })).not.toContain(TOKEN);
      for (const t of [EN, DE]) {
        expect(JSON.stringify(describeBridgeError(error, t, APP))).not.toContain(TOKEN);
      }
    }
  });
});

describe('texts for a failed connection', () => {
  it('names the network, the APP_ORIGINS of the bridge and the certificate when nothing answers', () => {
    const text = describeBridgeError(new BridgeError('network', 'network'), EN, APP);
    expect(text.title).toBe(EN.bridge.errors.network);
    expect(text.hints.join(' ')).toContain('APP_ORIGINS');
    expect(text.hints.join(' ')).toContain(APP);
    expect(text.hints.join(' ')).toContain('VPN');
    expect(text.hints).toContain(EN.bridge.hints.certificate);
  });

  it('says that the token was refused, with the message of the bridge, in both languages', () => {
    const error = new BridgeError('unauthorized', 'Der Token ist ungültig.', 401, 'unauthorized');
    const de = describeBridgeError(error, DE, APP);
    expect(de.title).toBe(DE.bridge.errors.unauthorized);
    expect(de.hints).toContain(DE.bridge.hints.serverMessage('Der Token ist ungültig.'));
    expect(describeBridgeError(error, EN, APP).title).toBe(EN.bridge.errors.unauthorized);
  });

  it('has a text for every kind of error and for unknown errors', () => {
    const kinds = [
      'network',
      'timeout',
      'unauthorized',
      'forbidden',
      'http',
      'invalid_response',
      'unsupported_version',
    ] as const;
    for (const kind of kinds) {
      for (const t of [EN, DE]) {
        expect(describeBridgeError(new BridgeError(kind, 'm', 500), t, APP).title).not.toBe('');
      }
    }
    expect(describeBridgeError(new Error('x'), EN, APP)).toEqual({
      title: EN.bridge.errors.unknown,
      hints: [],
    });
  });
});

describe('status light', () => {
  it('follows the settings and the last check', () => {
    expect(bridgeStatus(false, undefined, null)).toBe('unconfigured');
    expect(bridgeStatus(true, undefined, null)).toBe('checking');
    expect(bridgeStatus(true, { status: 'ok', version: '0.1.0', mock_hardware: false }, null)).toBe(
      'connected',
    );
    expect(bridgeStatus(true, undefined, new BridgeError('unauthorized', 'x', 401))).toBe('token');
    expect(bridgeStatus(true, undefined, new BridgeError('forbidden', 'x', 403))).toBe('token');
    expect(bridgeStatus(true, undefined, new BridgeError('network', 'x'))).toBe('unreachable');
    expect(bridgeStatus(true, undefined, new BridgeError('timeout', 'x'))).toBe('unreachable');
    expect(bridgeStatus(true, undefined, new Error('x'))).toBe('unreachable');
  });
});

describe('guards of the client and the schemas in src/shared agree', () => {
  const samples: unknown[] = [
    HEALTH,
    { ...HEALTH, mock_hardware: 'yes' },
    { ...HEALTH, status: 'down' },
    { status: 'ok', version: '1.0.0' },
    bridgeError('unauthorized', 'x'),
    { error: { code: 'forbidden', message: 'x', details: [{ path: 'a', message: 'b' }] } },
    { error: { code: 1, message: 'x' } },
    { error: 'x' },
    null,
    'text',
  ];

  it.each(samples.map((sample) => [JSON.stringify(sample), sample]))('%s', (_name, sample) => {
    expect(isBridgeHealth(sample)).toBe(BridgeHealthSchema.safeParse(sample).success);
    expect(isBridgeErrorResponse(sample)).toBe(BridgeErrorResponseSchema.safeParse(sample).success);
  });
});
