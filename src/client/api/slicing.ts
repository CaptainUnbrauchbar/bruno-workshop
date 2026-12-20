// The bridge's slicing on the server (AP-60) for the slicing view (AP-61): admin only, from the admin's browser
// straight to the bridge, as every other call of api/bridge.ts (its token, language, time limits and errors). The
// guards check the answers by hand (zod stays out of the bundle); bridge-slicing.test.ts compares them with the
// schemas in src/shared/bridgeSlicing.ts.
//
// A slicing never starts a print: its result is an ordinary job of the bridge's queue, on hold, released and started
// only through the queue's own release, with its pre-flight and the plate's confirmation.

import type {
  Slicing,
  SlicingList,
  SlicingProfile,
  SlicingProfileList,
  StartSlicingBody,
} from '../../shared/bridgeSlicing';
import type { BridgeFilamentTarget } from '../../shared/bridge';
import type { BridgeSettings } from '../lib/bridge';
import { BLP_MAX_BYTES, gunzipIfNeeded } from '../lib/blp';
import { isHeldJob } from '../lib/slicing';
import { bridgeApi, bridgeBytesRequest, bridgeRequest, type ReadOptions } from './bridge';

/** The preview is about a megabyte for a large print, over the VPN: more time than a JSON call. */
export const SLICING_PREVIEW_TIMEOUT_MS = 60_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === 'string';
const isStringOrNull = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isGramsOrNull = (value: unknown) => value === null || (isNumber(value) && value >= 0);
const isCountOrNull = (value: unknown) =>
  value === null || (Number.isInteger(value) && (value as number) >= 0);
const isId = (value: unknown) => Number.isInteger(value) && (value as number) >= 1;

export function isSlicingProfile(value: unknown): value is SlicingProfile {
  if (!isRecord(value)) return false;
  return (
    isString(value.id) &&
    value.id !== '' &&
    isString(value.name) &&
    isString(value.source) &&
    value.source !== '' &&
    (value.layer_height_mm === null || (isNumber(value.layer_height_mm) && value.layer_height_mm > 0)) &&
    typeof value.supports === 'boolean' &&
    isStringOrNull(value.support_type) &&
    isStringOrNull(value.inherits)
  );
}

export function isSlicingProfileList(value: unknown): value is SlicingProfileList {
  if (!isRecord(value)) return false;
  return (
    Array.isArray(value.profiles) &&
    value.profiles.every(isSlicingProfile) &&
    isStringOrNull(value.machine) &&
    Number.isInteger(value.max_model_bytes) &&
    Array.isArray(value.formats) &&
    value.formats.every(isString) &&
    typeof value.mock === 'boolean'
  );
}

function isTarget(value: unknown): value is BridgeFilamentTarget {
  if (!isRecord(value)) return false;
  if (value.kind === 'external') return true;
  return (
    value.kind === 'ams' &&
    Number.isInteger(value.unit) &&
    (value.unit as number) >= 0 &&
    Number.isInteger(value.slot) &&
    (value.slot as number) >= 0
  );
}

const isRotation = (value: unknown) =>
  isRecord(value) && isNumber(value.x) && isNumber(value.y) && isNumber(value.z);

const isProblem = (value: unknown) =>
  isRecord(value) &&
  isString(value.code) &&
  value.code !== '' &&
  isString(value.message) &&
  isStringOrNull(value.detail);

function isError(value: unknown): boolean {
  return (
    isProblem(value) && isRecord(value) && (value.exit_code === null || Number.isInteger(value.exit_code))
  );
}

function isResult(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    isCountOrNull(value.print_time_seconds) &&
    isGramsOrNull(value.filament_grams) &&
    isGramsOrNull(value.support_grams) &&
    isGramsOrNull(value.filament_meters) &&
    isCountOrNull(value.layer_count) &&
    typeof value.preview === 'boolean'
  );
}

function isFilament(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    isString(value.preset) &&
    isString(value.preset_source) &&
    isStringOrNull(value.filament_id) &&
    isStringOrNull(value.material) &&
    isStringOrNull(value.color_hex)
  );
}

export function isSlicing(value: unknown): value is Slicing {
  if (!isRecord(value)) return false;
  const v = value;
  return (
    isString(v.id) &&
    v.id !== '' &&
    isId(v.request_id) &&
    isId(v.file_id) &&
    isStringOrNull(v.filename) &&
    isString(v.status) &&
    v.status !== '' &&
    isString(v.status_since) &&
    isString(v.created_at) &&
    isStringOrNull(v.ended_at) &&
    isRecord(v.profile) &&
    isString(v.profile.id) &&
    isString(v.profile.name) &&
    isTarget(v.target) &&
    (v.spool_id === null || isId(v.spool_id)) &&
    (v.filament === null || isFilament(v.filament)) &&
    isRotation(v.rotate) &&
    typeof v.orient === 'boolean' &&
    isStringOrNull(v.plate_type) &&
    isCountOrNull(v.fetched_bytes) &&
    isCountOrNull(v.total_bytes) &&
    (v.error === null || isError(v.error)) &&
    Array.isArray(v.warnings) &&
    v.warnings.every(isProblem) &&
    (v.job_id === null || isId(v.job_id)) &&
    (v.result === null || isResult(v.result))
  );
}

export function isSlicingList(value: unknown): value is SlicingList {
  if (!isRecord(value)) return false;
  return Array.isArray(value.slicings) && value.slicings.every(isSlicing) && isStringOrNull(value.active_id);
}

/** The slicing of a live `slicing` message (`{ type: 'slicing', slicing }`), or `null` when it does not pass. */
export function slicingOfLiveMessage(message: unknown): Slicing | null {
  if (!isRecord(message) || message.type !== 'slicing') return null;
  return isSlicing(message.slicing) ? message.slicing : null;
}

export const slicingApi = {
  /** The process profiles that fit the server's printer preset, and what a slicing takes. */
  profiles: (settings: BridgeSettings, options: ReadOptions = {}) =>
    bridgeRequest<SlicingProfileList>(settings, '/api/slicing/profiles', {
      ...options,
      guard: isSlicingProfileList,
    }),
  /**
   * Begins a slicing (202, `fetching`); the bridge fetches the model from the app itself. 409 while another runs, for
   * a plate or slot it does not know or an empty one; 400 for a profile that is gone. Nothing is released or started.
   */
  start: (settings: BridgeSettings, body: StartSlicingBody, options: ReadOptions = {}) =>
    bridgeRequest<Slicing>(settings, '/api/slicings', { ...options, method: 'POST', body, guard: isSlicing }),
  /** The latest slicings of one print request, the newest first, and the one under way (of any request). */
  list: (settings: BridgeSettings, requestId: number, options: ReadOptions = {}) =>
    bridgeRequest<SlicingList>(settings, `/api/slicings?request_id=${requestId}`, {
      ...options,
      guard: isSlicingList,
    }),
  get: (settings: BridgeSettings, id: string, options: ReadOptions = {}) =>
    bridgeRequest<Slicing>(settings, `/api/slicings/${encodeURIComponent(id)}`, {
      ...options,
      guard: isSlicing,
    }),
  /** Stops a slicing that fetches or slices; 409 once it imports (its job exists then) or has ended. */
  cancel: (settings: BridgeSettings, id: string, options: ReadOptions = {}) =>
    bridgeRequest<Slicing>(settings, `/api/slicings/${encodeURIComponent(id)}/cancel`, {
      ...options,
      method: 'POST',
      guard: isSlicing,
    }),
  /**
   * The preview's bytes (BLP v1), unpacked; 404 when the slicing has none. Neither the body nor its unpacking may
   * pass `BLP_MAX_BYTES` (`BlpError` `too_large`).
   */
  preview: async (settings: BridgeSettings, id: string, options: ReadOptions = {}): Promise<Uint8Array> => {
    const bytes = await bridgeBytesRequest(settings, `/api/slicings/${encodeURIComponent(id)}/preview`, {
      timeoutMs: SLICING_PREVIEW_TIMEOUT_MS,
      ...options,
      accept: 'application/octet-stream',
      maxBytes: BLP_MAX_BYTES,
    });
    return gunzipIfNeeded(bytes, BLP_MAX_BYTES);
  },
};

/** The calls `startSlicing` makes; the tests hand in their own. */
export interface StartSlicingCalls {
  start: (settings: BridgeSettings, body: StartSlicingBody) => Promise<Slicing>;
  job: (settings: BridgeSettings, id: number) => Promise<{ status: string; on_hold: boolean }>;
  deleteJob: (settings: BridgeSettings, id: number) => Promise<void>;
}

const BRIDGE_CALLS: StartSlicingCalls = {
  start: (settings, body) => slicingApi.start(settings, body),
  job: (settings, id) => bridgeApi.job(settings, id),
  deleteJob: (settings, id) => bridgeApi.deleteJob(settings, id),
};

/**
 * Starts a slicing; `replaceJob` names the job of the result before it, so that slicing again (another spool, other
 * settings) leaves one job in the queue, not two. That job is deleted only once the bridge has taken the new slicing
 * (202): a refused start (409 busy or slot, 400 profile) leaves it as it was. And only while it still waits on hold –
 * one released or printing since stays.
 *
 * Interim: once the bridge takes `replaces_job_id` on `POST /api/slicings` (it then deletes the old job inside the
 * queue's transaction when the new result is imported), this sends that field and the deleting below goes.
 */
export async function startSlicing(
  settings: BridgeSettings,
  body: StartSlicingBody,
  replaceJob: number | null | undefined,
  calls: StartSlicingCalls = BRIDGE_CALLS,
): Promise<Slicing> {
  const slicing = await calls.start(settings, body);
  if (replaceJob) {
    const job = await calls.job(settings, replaceJob).catch(() => null);
    if (job && isHeldJob(job)) await calls.deleteJob(settings, replaceJob).catch(() => undefined);
  }
  return slicing;
}
