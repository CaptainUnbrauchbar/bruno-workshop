// Client for the bridge (`bonzai-backend` on the home server; umbrella repo, docs/DECISIONS.md E3). The admin's
// browser calls it directly – never through the Worker – with the admin's bridge token from this device
// (lib/bridge.ts). The bridge only answers pages whose origin is in its `APP_ORIGINS`.
//
// Every call: `Authorization: Bearer <token>`, `Accept-Language` in the active language (the bridge answers its
// errors in English or German), no cookies, no cache, no referrer, and a time limit. Errors become a BridgeError
// whose `kind` says what went wrong; `describeBridgeError` turns it into texts for people. The token never appears
// in an error, a log line or a query key.

import type { Language } from '../../shared/i18n/core';
import type { BridgeErrorResponse, BridgeHealth, LiveTicket, PrinterSnapshot } from '../../shared/bridge';
import {
  FILAMENT_COLOR_HEX,
  PLATE_STATES,
  PRINTER_SNAPSHOT_VERSION,
  PRINTER_SOURCES,
  PRINTER_STATES,
} from '../../shared/printer';
import type { Messages } from '../i18n';
import { getLanguage } from '../i18n';
import type { BridgeSettings } from '../lib/bridge';

/** How long a call may take before it counts as unreachable. */
export const BRIDGE_TIMEOUT_MS = 8000;

export type BridgeErrorKind =
  /** No answer at all: offline, wrong address, not in the network of the bridge, CORS (origin not in
   * `APP_ORIGINS`), an invalid certificate. The browser does not say which. */
  | 'network'
  /** No answer within the time limit. */
  | 'timeout'
  /** 401: the token is missing or wrong. */
  | 'unauthorized'
  /** 403: the token is of a kind the route does not accept, or the origin was refused. */
  | 'forbidden'
  /** Any other error answer of the bridge, with its message. */
  | 'http'
  /** An answer that is not what the bridge sends: probably something else at that address. */
  | 'invalid_response'
  /** The bridge speaks a newer version of a contract than this app reads (`code`: which one, `message`: the
   * version the bridge sent). */
  | 'unsupported_version';

export class BridgeError extends Error {
  readonly kind: BridgeErrorKind;
  readonly status: number;
  /** Error code of the bridge (`not_found`, `validation_error` …), empty without an error body. */
  readonly code: string;
  readonly details: { path: string; message: string }[];

  constructor(
    kind: BridgeErrorKind,
    message: string,
    status = 0,
    code = '',
    details: { path: string; message: string }[] = [],
  ) {
    super(message);
    this.name = 'BridgeError';
    this.kind = kind;
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function isBridgeErrorResponse(value: unknown): value is BridgeErrorResponse {
  if (typeof value !== 'object' || value === null || !('error' in value)) return false;
  const error = (value as { error: unknown }).error;
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { code?: unknown }).code === 'string' &&
    typeof (error as { message?: unknown }).message === 'string'
  );
}

export function isBridgeHealth(value: unknown): value is BridgeHealth {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Partial<BridgeHealth>;
  return v.status === 'ok' && typeof v.version === 'string' && typeof v.mock_hardware === 'boolean';
}

export function isLiveTicket(value: unknown): value is LiveTicket {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Partial<LiveTicket>;
  return (
    typeof v.ticket === 'string' &&
    v.ticket.length > 0 &&
    typeof v.expires_at === 'string' &&
    typeof v.expires_in_seconds === 'number'
  );
}

// --- Guard of the printer snapshot: the zod schema of src/shared/bridge.ts by hand (zod stays out of the bundle);
// test/unit/client/bridge-printer.test.ts holds both to the same answers. Unknown fields are ignored, as zod does.

type Check = (value: unknown) => boolean;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isString: Check = (value) => typeof value === 'string';
const isTime: Check = (value) => typeof value === 'string' && value.length > 0;
const isBoolean: Check = (value) => typeof value === 'boolean';
const isNumber: Check = (value) => typeof value === 'number' && Number.isFinite(value);
const isInt =
  (min: number, max = Number.MAX_SAFE_INTEGER): Check =>
  (value) =>
    Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
const isRange =
  (min: number, max: number): Check =>
  (value) =>
    isNumber(value) && (value as number) >= min && (value as number) <= max;
const oneOf =
  (values: readonly unknown[]): Check =>
  (value) =>
    values.includes(value);
const nullable =
  (check: Check): Check =>
  (value) =>
    value === null || check(value);
const arrayOf =
  (check: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every(check);
const shape =
  (fields: Record<string, Check>): Check =>
  (value) =>
    isRecord(value) && Object.entries(fields).every(([key, check]) => check(value[key]));

const isTemperature = shape({ current: nullable(isNumber), target: nullable(isNumber) });
const filamentChecks: Record<string, Check> = {
  present: nullable(isBoolean),
  material: nullable(isString),
  name: nullable(isString),
  color_hex: nullable((value) => typeof value === 'string' && FILAMENT_COLOR_HEX.test(value)),
  remain_percent: nullable(isInt(0, 100)),
  bambu_spool: nullable(isBoolean),
  in_use: isBoolean,
};

const isPrinterSnapshotShape = shape({
  schema_version: (value) => value === PRINTER_SNAPSHOT_VERSION,
  generated_at: isTime,
  source: oneOf(PRINTER_SOURCES),
  connection: shape({ reachable: isBoolean, since: nullable(isTime), last_report_at: nullable(isTime) }),
  state: oneOf(PRINTER_STATES),
  job: nullable(
    shape({
      name: nullable(isString),
      plate: nullable(isInt(1)),
      progress_percent: nullable(isInt(0, 100)),
      layer_current: nullable(isInt(0)),
      layer_total: nullable(isInt(0)),
      remaining_minutes: nullable(isInt(0)),
      started_at: nullable(isTime),
    }),
  ),
  temperatures: shape({ nozzle: isTemperature, bed: isTemperature, chamber: nullable(isTemperature) }),
  ams: arrayOf(
    shape({
      id: isInt(0),
      humidity_percent: nullable(isRange(0, 100)),
      temperature: nullable(isNumber),
      firmware: nullable(isString),
      trays: arrayOf(shape({ slot: isInt(0), ...filamentChecks })),
    }),
  ),
  external_spool: nullable(shape(filamentChecks)),
  plate: shape({ state: oneOf(PLATE_STATES), since: isTime, type: nullable(isString) }),
  firmware: shape({ printer: nullable(isString) }),
  usb_stick: nullable(isBoolean),
  door_open: nullable(isBoolean),
});

export function isPrinterSnapshot(value: unknown): value is PrinterSnapshot {
  return isPrinterSnapshotShape(value);
}

/**
 * Checks an answer of `GET /api/printer`. A snapshot of another `schema_version` is not read at all (its fields
 * may mean something else now): `unsupported_version` with the version in `message`. Anything else that does not
 * fit: `invalid_response`.
 */
export function parsePrinterSnapshot(value: unknown, status = 200): PrinterSnapshot {
  if (isRecord(value) && 'schema_version' in value && value.schema_version !== PRINTER_SNAPSHOT_VERSION) {
    throw new BridgeError('unsupported_version', String(value.schema_version), status, 'printer_snapshot');
  }
  if (!isPrinterSnapshot(value)) throw new BridgeError('invalid_response', 'invalid response', status);
  return value;
}

export interface BridgeRequestOptions<T> {
  method?: string;
  /** JSON body. */
  body?: unknown;
  /** Checks the answer; without it the answer is taken as it is. */
  guard?: (value: unknown) => value is T;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Defaults to the active language of the app. */
  language?: Language;
  /** For tests. */
  fetch?: typeof fetch;
}

/** One call to the bridge. `path` starts with `/api/`. */
export async function bridgeRequest<T>(
  settings: BridgeSettings,
  path: string,
  options: BridgeRequestOptions<T> = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Accept-Language': options.language ?? getLanguage(),
    Authorization: `Bearer ${settings.token}`,
  };
  let body: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? BRIDGE_TIMEOUT_MS);
  const abort = () => controller.abort();
  options.signal?.addEventListener('abort', abort);

  const doFetch = options.fetch ?? globalThis.fetch;
  // Not typed as RequestInit on purpose: the Workers types the tests compile with lack the browser-only fields.
  const init = {
    method: options.method ?? 'GET',
    headers,
    body,
    mode: 'cors',
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    signal: controller.signal,
  } as const;
  try {
    let res: Response;
    try {
      res = await doFetch(settings.url + path, init);
    } catch (err) {
      if (timedOut) throw new BridgeError('timeout', 'timeout');
      // Aborted by the caller (a query that is no longer needed): pass it on as it is.
      if (options.signal?.aborted) throw err;
      throw new BridgeError('network', 'network');
    }

    if (res.status === 204) return undefined as T;
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      if (timedOut) throw new BridgeError('timeout', 'timeout');
      data = null;
    }
    if (!res.ok) {
      const kind: BridgeErrorKind =
        res.status === 401 ? 'unauthorized' : res.status === 403 ? 'forbidden' : 'http';
      if (isBridgeErrorResponse(data)) {
        throw new BridgeError(kind, data.error.message, res.status, data.error.code, data.error.details);
      }
      // An error without the bridge's error body: something else answered (a proxy, another server).
      throw new BridgeError(kind === 'http' ? 'invalid_response' : kind, `HTTP ${res.status}`, res.status);
    }
    if (options.guard && !options.guard(data)) {
      throw new BridgeError('invalid_response', 'invalid response', res.status);
    }
    return data as T;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
  }
}

/** The routes of the bridge the app uses so far. */
export const bridgeApi = {
  /** Cheap and token-checked: accepts every kind of token of the bridge (admin, panel, slicer). */
  health: (settings: BridgeSettings, options: Omit<BridgeRequestOptions<BridgeHealth>, 'guard'> = {}) =>
    bridgeRequest<BridgeHealth>(settings, '/api/health', { ...options, guard: isBridgeHealth }),
  /** The printer snapshot; tokens admin and panel (the slicer's gets 403). */
  printer: async (
    settings: BridgeSettings,
    options: Omit<BridgeRequestOptions<unknown>, 'guard' | 'method' | 'body'> = {},
  ): Promise<PrinterSnapshot> =>
    parsePrinterSnapshot(await bridgeRequest<unknown>(settings, '/api/printer', options)),
  /** A single-use ticket for the live WebSocket (`GET /api/printer/live?ticket=…`); tokens admin and panel. */
  liveTicket: (
    settings: BridgeSettings,
    options: Omit<BridgeRequestOptions<LiveTicket>, 'guard' | 'method' | 'body'> = {},
  ) =>
    bridgeRequest<LiveTicket>(settings, '/api/printer/live/ticket', {
      ...options,
      method: 'POST',
      guard: isLiveTicket,
    }),
};

export interface BridgeErrorText {
  /** One line: what happened. */
  title: string;
  /** What the admin can check, most likely first. */
  hints: string[];
}

/** Texts for people. `appOrigin` is the address of this app, which the bridge must list in `APP_ORIGINS`. */
export function describeBridgeError(error: unknown, t: Messages, appOrigin: string): BridgeErrorText {
  const b = t.bridge;
  if (!(error instanceof BridgeError)) return { title: b.errors.unknown, hints: [] };
  switch (error.kind) {
    case 'network':
      return {
        title: b.errors.network,
        hints: [b.hints.network, b.hints.origin(appOrigin), b.hints.certificate, b.hints.running],
      };
    case 'timeout':
      return { title: b.errors.timeout, hints: [b.hints.network, b.hints.running] };
    case 'unauthorized':
      return { title: b.errors.unauthorized, hints: [b.hints.token, b.hints.serverMessage(error.message)] };
    case 'forbidden':
      return { title: b.errors.forbidden, hints: [b.hints.adminToken, b.hints.serverMessage(error.message)] };
    case 'invalid_response':
      return { title: b.errors.invalidResponse(error.status), hints: [b.hints.address] };
    case 'http':
      return { title: b.errors.http(error.status), hints: [b.hints.serverMessage(error.message)] };
    case 'unsupported_version':
      return { title: b.errors.unsupportedVersion(error.message), hints: [b.hints.updateApp] };
  }
}

/** What the status light shows. */
export type BridgeStatus = 'unconfigured' | 'checking' | 'connected' | 'token' | 'unreachable';

/** The status from the settings and the last health check (`error` of the check, if it failed). */
export function bridgeStatus(
  configured: boolean,
  health: BridgeHealth | undefined,
  error: unknown,
): BridgeStatus {
  if (!configured) return 'unconfigured';
  if (error instanceof BridgeError) {
    return error.kind === 'unauthorized' || error.kind === 'forbidden' ? 'token' : 'unreachable';
  }
  if (error) return 'unreachable';
  return health ? 'connected' : 'checking';
}
