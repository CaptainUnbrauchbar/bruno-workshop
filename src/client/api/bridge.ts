// Client for the bridge (`bruno-bridge` on the home server; umbrella repo, docs/DECISIONS.md E3). The admin's
// browser calls it directly – never through the Worker – with the admin's bridge token from this device
// (lib/bridge.ts). The bridge only answers pages whose origin is in its `APP_ORIGINS`.
//
// Every call: `Authorization: Bearer <token>`, `Accept-Language` in the active language (the bridge answers its
// errors in English or German), no cookies, no cache, no referrer, and a time limit. Errors become a BridgeError
// whose `kind` says what went wrong; `describeBridgeError` turns it into texts for people. The token never appears
// in an error, a log line or a query key.

import type { Language } from '../../shared/i18n/core';
import type {
  BridgeCameraStatus,
  BridgeCameraViewing,
  BridgeErrorResponse,
  BridgeFilamentTarget,
  BridgeHealth,
  BridgeJob,
  BridgeJobPowerOffAfterRequest,
  BridgePlateStatus,
  BridgePlugStatus,
  BridgePlugSwitchRequest,
  BridgePlugSwitchResult,
  BridgeQueueOverview,
  BridgeReleaseRequest,
  BridgeRunoutForecast,
  BridgeSlot,
  BridgeSlotAssignResult,
  BridgeSlotReleaseResult,
  BridgeRunoutState,
  BridgeSlotList,
  BridgeSpool,
  BridgeSpoolList,
  AirductControlResult,
  DetectPlateResult,
  FanControlResult,
  FilamentChangeResult,
  LightControlResult,
  LoadFilamentRequest,
  SetAirductRequest,
  SetFanRequest,
  SetTemperatureRequest,
  TemperatureControlResult,
  LiveTicket,
  PrinterControlResult,
  PrinterSnapshot,
  SetLightRequest,
  SetSpeedRequest,
  SpeedControlResult,
} from '../../shared/bridge';
import {
  BRIDGE_PLUG_STATES,
  BRIDGE_SPOOL_LIMIT,
  FILAMENT_COLOR_HEX,
  PLATE_STATES,
  PRINTER_SNAPSHOT_VERSION,
  PRINTER_SOURCES,
  PRINTER_STATES,
  SPEED_LEVELS,
  type AirductMode,
  type BridgeJobMove,
  type Heater,
  type BridgePrintOutcome,
  type PlateType,
  type SpeedLevel,
} from '../../shared/printer';
import type { Messages } from '../i18n';
import { getLanguage } from '../i18n';
import { readCapped } from '../lib/blp';
import type { BridgeSettings } from '../lib/bridge';
import { localNetworkBlock, type LocalNetworkBlock } from '../lib/localNetwork';

/** How long a call may take before it counts as unreachable. */
export const BRIDGE_TIMEOUT_MS = 8000;
/** `POST /api/printer/ignore` waits up to 10 s for the printer to confirm: that plus room for the network. */
export const BRIDGE_IGNORE_TIMEOUT_MS = 20_000;
/** Pause, resume, stop, speed and light: the bridge waits up to 10 s for a report that shows the change. */
export const BRIDGE_CONTROL_TIMEOUT_MS = 20_000;
/** `POST /api/plate/detect` waits for the scan (up to 90 s, then 5 s to settle): that plus room for the network. */
export const BRIDGE_DETECT_TIMEOUT_MS = 120_000;
/** How often a read of the bridge is tried again after a network error, and the pause before each try. */
export const BRIDGE_READ_RETRIES = 2;
export const BRIDGE_READ_RETRY_DELAY_MS = 400;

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

/**
 * The `retry` of a query that reads the bridge: again after a network error only, at most
 * `BRIDGE_READ_RETRIES` times. A browser can drop a call before it reaches the bridge (Firefox, now and then,
 * right after quick reloads of the page), and without a retry the view showed "unreachable" until its next poll.
 * A time-out, an answer of the bridge (a refused token, an error, an unreadable answer) and a cancelled query are
 * not retried: they would only come again, or nobody waits for them; nor is a call the browser itself blocks.
 */
export function retryBridgeRead(failureCount: number, error: Error): boolean {
  return (
    error instanceof BridgeError &&
    error.kind === 'network' &&
    error.localNetwork !== 'denied' &&
    failureCount < BRIDGE_READ_RETRIES
  );
}

export class BridgeError extends Error {
  readonly kind: BridgeErrorKind;
  readonly status: number;
  /** Error code of the bridge (`not_found`, `validation_error` …), empty without an error body. */
  readonly code: string;
  readonly details: { path: string; message: string }[];
  /** The job as it is now, when the error body carries one (a release whose pre-flight changed, `ReleaseConflict`);
   * `null` otherwise and for a `job` that does not pass the guard. */
  readonly job: BridgeJob | null;
  /** The spools a release is expected to empty, when the error body carries them (a release refused for the run-out
   * prompt, `ReleaseConflict.runout`); `null` otherwise. Entries that do not pass the guard are dropped. */
  readonly runout: BridgeRunoutForecast[] | null;
  /** `network` and `timeout`: the browser's permission for the local network is missing; `null` otherwise. */
  readonly localNetwork: LocalNetworkBlock | null;

  constructor(
    kind: BridgeErrorKind,
    message: string,
    status = 0,
    code = '',
    details: { path: string; message: string }[] = [],
    job: BridgeJob | null = null,
    runout: BridgeRunoutForecast[] | null = null,
    localNetwork: LocalNetworkBlock | null = null,
  ) {
    super(message);
    this.name = 'BridgeError';
    this.kind = kind;
    this.status = status;
    this.code = code;
    this.details = details;
    this.job = job;
    this.runout = runout;
    this.localNetwork = localNetwork;
  }
}

/** The error of a call that got no answer, with what the browser's permission for the local network says about it. */
async function noAnswer(kind: 'network' | 'timeout', settings: BridgeSettings): Promise<BridgeError> {
  return new BridgeError(kind, kind, 0, '', [], null, null, await localNetworkBlock(settings.url));
}

/** The error of an error body, with the job and the run-out forecast it may carry. */
function errorOfBody(kind: BridgeErrorKind, status: number, data: BridgeErrorResponse): BridgeError {
  const { job, runout } = data as { job?: unknown; runout?: unknown };
  const forecasts = Array.isArray(runout) ? runout.filter(isBridgeRunoutForecast) : [];
  return new BridgeError(
    kind,
    data.error.message,
    status,
    data.error.code,
    data.error.details,
    isBridgeJob(job) ? job : null,
    forecasts.length > 0 ? forecasts : null,
  );
}

const isGrams = (value: unknown): boolean =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isCount = (value: unknown): boolean => Number.isInteger(value) && (value as number) >= 0;

/** A slot of an AMS, or the external spool (`FilamentTarget`). */
export function isFilamentTarget(value: unknown): value is BridgeFilamentTarget {
  if (typeof value !== 'object' || value === null) return false;
  const { kind, unit, slot } = value as Record<string, unknown>;
  return kind === 'external' || (kind === 'ams' && isCount(unit) && isCount(slot));
}

/** One spool of a release refused for the run-out prompt (`RunoutForecast`). */
export function isBridgeRunoutForecast(value: unknown): value is BridgeRunoutForecast {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    isFilamentTarget(v.target) &&
    isGrams(v.remaining_grams) &&
    isGrams(v.needed_grams) &&
    isGrams(v.ahead_grams) &&
    typeof v.estimated === 'boolean' &&
    (v.tight === undefined || v.tight === true)
  );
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

export function isBridgeCameraStatus(value: unknown): value is BridgeCameraStatus {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Partial<BridgeCameraStatus>).available === 'boolean'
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
/** A field a newer bridge added: absent on older ones. */
const optional =
  (check: Check): Check =>
  (value) =>
    value === undefined || check(value);
const arrayOf =
  (check: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every(check);
const shape =
  (fields: Record<string, Check>): Check =>
  (value) =>
    isRecord(value) && Object.entries(fields).every(([key, check]) => check(value[key]));

const isTemperature = shape({ current: nullable(isNumber), target: nullable(isNumber) });
/** A name of a list the bridge may extend (a stage, a firmware status): any non-empty string. */
const isNonEmptyText: Check = (value) => typeof value === 'string' && value.length > 0;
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
      drying: optional(
        nullable(
          shape({
            active: isBoolean,
            filament: nullable(isString),
            temperature_c: nullable(isNumber),
            duration_hours: nullable(isNumber),
            remaining_minutes: nullable(isInt(0)),
            reason_codes: arrayOf(isInt(Number.MIN_SAFE_INTEGER)),
          }),
        ),
      ),
      trays: arrayOf(
        shape({ slot: isInt(0), ...filamentChecks, reading: optional((value) => value === true) }),
      ),
    }),
  ),
  external_spool: nullable(shape(filamentChecks)),
  plate: shape({ state: oneOf(PLATE_STATES), since: isTime, type: nullable(isString) }),
  firmware: shape({
    printer: nullable(isString),
    check: optional(shape({ status: isNonEmptyText, tested: isString, tested_on: isString })),
  }),
  usb_stick: nullable(isBoolean),
  door_open: nullable(isBoolean),
  print_error: optional(nullable(isInt(0))),
  print_error_message: optional(nullable(isString)),
  detected_plate_id: optional(nullable(isString)),
  detected_plate_type: optional(nullable(isString)),
  speed_level: optional(nullable(oneOf(SPEED_LEVELS))),
  chamber_light: optional(nullable(isBoolean)),
  heat_off_at: optional(shape({ nozzle: nullable(isTime), bed: nullable(isTime) })),
  filament_changing: optional(isBoolean),
  stage: optional(
    nullable(
      shape({
        code: isInt(Number.MIN_SAFE_INTEGER),
        name: isNonEmptyText,
        label: isString,
        phase: optional(isNonEmptyText),
        phase_label: optional(isString),
      }),
    ),
  ),
  fans: optional(
    nullable(
      shape({
        part_cooling_percent: nullable(isInt(0, 100)),
        chamber_percent: nullable(isInt(0, 100)),
        heatbreak_percent: nullable(isInt(0, 100)),
      }),
    ),
  ),
  camera_checks: optional(
    nullable(
      shape({
        spaghetti_detector: nullable(isBoolean),
        print_halt: nullable(isBoolean),
        halt_print_sensitivity: nullable(isString),
        printing_monitor: nullable(isBoolean),
        first_layer_inspector: nullable(isBoolean),
        buildplate_marker_detector: nullable(isBoolean),
      }),
    ),
  ),
});

export function isPrinterSnapshot(value: unknown): value is PrinterSnapshot {
  return isPrinterSnapshotShape(value);
}

const isNonNegativeNumber: Check = (value) => isNumber(value) && (value as number) >= 0;
const isPositiveNumber: Check = (value) => isNumber(value) && (value as number) > 0;
const isNonEmptyString: Check = (value) => typeof value === 'string' && value.length > 0;
/** A status or reason of a list the bridge may extend (`OpenEnum` in shared/bridge.ts): any non-empty string. */
const isOpenEnum = isNonEmptyString;

const isBridgePlateStatusShape = shape({
  state: oneOf(PLATE_STATES),
  since: isTime,
  type: nullable(isString),
  last_job_id: nullable(isInt(1)),
});

export function isBridgePlateStatus(value: unknown): value is BridgePlateStatus {
  return isBridgePlateStatusShape(value);
}

const isBridgeJobFilament = shape({
  id: isInt(1),
  type: isNonEmptyString,
  color_hex: nullable((value) => typeof value === 'string' && FILAMENT_COLOR_HEX.test(value)),
  tray_info_idx: nullable(isString),
  used_grams: nullable(isNonNegativeNumber),
  used_meters: nullable(isNonNegativeNumber),
});

const isBbox: Check = (value) => Array.isArray(value) && value.length === 4 && value.every(isNumber);

const isBridgeJobObject = shape({
  id: isInt(Number.MIN_SAFE_INTEGER),
  name: isString,
  skipped: isBoolean,
  bbox: nullable(isBbox),
});

const isPreflightMessage = shape({
  code: isString,
  scope: isOpenEnum,
  message: isString,
});

const spoolName = { spool_id: isInt(1), name: isString, code: nullable(isString) };

const isJobSpool = shape({ ...spoolName, filament_id: isInt(1) });

const isPreflightBlocker = shape({
  code: isString,
  scope: isOpenEnum,
  message: isString,
  filament_id: optional(isInt(1)),
  substitutes: optional(arrayOf(shape({ ...spoolName, target: isFilamentTarget }))),
});

const isPrintMapping = shape({
  use_ams: isBoolean,
  ams_mapping: arrayOf(isInt(Number.MIN_SAFE_INTEGER)),
  ams_mapping2: arrayOf(
    shape({
      ams_id: isInt(Number.MIN_SAFE_INTEGER),
      slot_id: isInt(Number.MIN_SAFE_INTEGER),
    }),
  ),
});

const isFilamentMapping = shape({
  filament_id: isInt(1),
  status: optional(isOpenEnum),
  match_kind: optional(isOpenEnum),
  target: optional(nullable(isFilamentTarget)),
  target_material: optional(nullable(isString)),
  target_color_hex: optional(nullable(isString)),
});

const isPreflightResult = shape({
  phase: isOpenEnum,
  status: oneOf(['passed', 'blocked']),
  checked_at: isTime,
  blockers: arrayOf(isPreflightBlocker),
  warnings: arrayOf(isPreflightMessage),
  notes: optional(arrayOf(isPreflightMessage)),
  print_mapping: nullable(isPrintMapping),
  filaments: optional(arrayOf(isFilamentMapping)),
});

const isJobPrintError = shape({
  code: isInt(1),
  hex: (value) => typeof value === 'string' && /^[0-9A-F]{8}$/.test(value),
  message: nullable(isString),
  hms: arrayOf(shape({ code: isNonEmptyString, message: nullable(isString) })),
});

const isBridgeJobShape = shape({
  id: isInt(1),
  request_id: nullable(isInt(1)),
  filename: isString,
  plate: isInt(1),
  status: isOpenEnum,
  queue_position: nullable(isInt(1)),
  on_hold: isBoolean,
  preflight: isOpenEnum,
  cancel_requested: isBoolean,
  failure_reason: nullable(isOpenEnum),
  outcome: nullable(isOpenEnum),
  requeued_from: nullable(isInt(1)),
  has_thumbnail: isBoolean,
  estimated_time_s: nullable(isInt(0)),
  weight_grams: nullable(isNonNegativeNumber),
  plate_type: nullable(isString),
  nozzle_diameter: nullable(isPositiveNumber),
  printer_model_id: nullable(isString),
  printer_model: nullable(isString),
  md5: nullable(isString),
  filaments: arrayOf(isBridgeJobFilament),
  objects: arrayOf(isBridgeJobObject),
  created_at: isTime,
  updated_at: isTime,
  started_at: nullable(isTime),
  finished_at: nullable(isTime),
  preflight_result: optional(nullable(isPreflightResult)),
  hold_reason: optional(nullable(isOpenEnum)),
  has_file: optional(isBoolean),
  preflight_fingerprint: optional(isString),
  power_off_after: optional(isBoolean),
  print_error: optional(nullable(isJobPrintError)),
  thumbnail_version: optional(nullable(isString)),
  filament_spools: optional(arrayOf(isJobSpool)),
});

export function isBridgeJob(value: unknown): value is BridgeJob {
  return isBridgeJobShape(value);
}

const isBridgeQueueDecision: Check = (value) => {
  if (!isRecord(value)) return false;
  if (value.action === 'start') return isInt(1)(value.job_id);
  if (value.action === 'wait') return isOpenEnum(value.reason);
  return false;
};

const isBridgeQueueOverviewShape = shape({
  plate: isBridgePlateStatusShape,
  decision: isBridgeQueueDecision,
  jobs: arrayOf(isBridgeJobShape),
  ended_total: optional(isInt(0)),
});

export function isBridgeQueueOverview(value: unknown): value is BridgeQueueOverview {
  return isBridgeQueueOverviewShape(value);
}

const isPrinterControlResultShape = shape({ state: isOpenEnum, confirmed_at: isTime });

export function isPrinterControlResult(value: unknown): value is PrinterControlResult {
  return isPrinterControlResultShape(value);
}

const isSpeedControlResultShape = shape({ speed_level: isOpenEnum, confirmed_at: isTime });

export function isSpeedControlResult(value: unknown): value is SpeedControlResult {
  return isSpeedControlResultShape(value);
}

const isLightControlResultShape = shape({ chamber_light: isBoolean, confirmed_at: isTime });

export function isLightControlResult(value: unknown): value is LightControlResult {
  return isLightControlResultShape(value);
}

const isTemperatureControlResultShape = shape({
  heater: oneOf(['nozzle', 'bed'] as const),
  target: isInt(0),
  reported_target: isInt(0),
  confirmed_at: isTime,
  off_at: nullable(isTime),
});

export function isTemperatureControlResult(value: unknown): value is TemperatureControlResult {
  return isTemperatureControlResultShape(value);
}

const isFanControlResultShape = shape({
  fan: oneOf(['part'] as const),
  percent: isInt(0, 100),
  reported_percent: isInt(0, 100),
  confirmed_at: isTime,
});

export function isFanControlResult(value: unknown): value is FanControlResult {
  return isFanControlResultShape(value);
}

const isAirductControlResultShape = shape({ mode: isOpenEnum, mode_id: isInt(0), confirmed_at: isTime });

export function isAirductControlResult(value: unknown): value is AirductControlResult {
  return isAirductControlResultShape(value);
}

const isFilamentChangeResultShape = shape({
  status: oneOf(['started'] as const),
  action: oneOf(['load', 'unload'] as const),
  ams_id: isInt(0),
  tray_id: isInt(0),
  started_at: isTime,
});

export function isFilamentChangeResult(value: unknown): value is FilamentChangeResult {
  return isFilamentChangeResultShape(value);
}

const isDetectPlateResultShape = shape({
  detected_plate_id: nullable(isString),
  detected_plate_type: nullable(isString),
  plate_type: nullable(isString),
  confirmed_at: isTime,
});

export function isDetectPlateResult(value: unknown): value is DetectPlateResult {
  return isDetectPlateResultShape(value);
}

// --- Guards of the slot and spool contracts (AP-33): the zod schemas of src/shared/bridge.ts by hand;
// test/unit/client/bridge-slots.test.ts holds both to the same answers.

const isBridgeSpoolShape = shape({
  id: isInt(1),
  name: isString,
  material: nullable(isString),
  color_name: nullable(isString),
  color_hex: nullable(isString),
  maker: nullable(isString),
  quantity_g: isNumber,
  nominal_weight_g: nullable(isNumber),
  bambu_tray_uuid: nullable(isString),
  filament_id: optional(nullable(isString)),
});

export function isBridgeSpool(value: unknown): value is BridgeSpool {
  return isBridgeSpoolShape(value);
}

const isBridgeSpoolListShape = shape({ spools: arrayOf(isBridgeSpoolShape), synced_at: nullable(isTime) });

export function isBridgeSpoolList(value: unknown): value is BridgeSpoolList {
  return isBridgeSpoolListShape(value);
}

const isAnyInt = isInt(Number.MIN_SAFE_INTEGER);

const isBridgeSlotShape = shape({
  ams_id: isAnyInt,
  tray_id: isAnyInt,
  external: isBoolean,
  present: nullable(isBoolean),
  state: nullable(isAnyInt),
  in_use: isBoolean,
  reported: nullable(
    shape({
      tray_type: nullable(isString),
      tray_info_idx: nullable(isString),
      color_hex: nullable(isString),
      nozzle_temp_min: nullable(isAnyInt),
      nozzle_temp_max: nullable(isAnyInt),
      cali_idx: nullable(isAnyInt),
      bambu: nullable(isBoolean),
      tray_uuid: nullable(isString),
    }),
  ),
  assignment: nullable(
    shape({ spool_id: isInt(1), source: isOpenEnum, assigned_at: isTime, cali_idx: nullable(isAnyInt) }),
  ),
  spool: nullable(isBridgeSpoolShape),
  unverified: optional(isBoolean),
  unknown_bambu_spool: isBoolean,
});

export function isBridgeSlot(value: unknown): value is BridgeSlot {
  return isBridgeSlotShape(value);
}

const isBridgeSlotListShape = shape({
  slots: arrayOf(isBridgeSlotShape),
  fresh: optional(isBoolean),
  stale_since: optional(nullable(isTime)),
  stale_reason: optional(nullable(isOpenEnum)),
  spools_stale: optional(isBoolean),
  spools_synced_at: optional(nullable(isTime)),
});

export function isBridgeSlotList(value: unknown): value is BridgeSlotList {
  return isBridgeSlotListShape(value);
}

// --- The run-out of the print that runs ---

const isRunoutSlot = shape({ ams_id: isInt(0), tray_id: isInt(0) });
const isRunoutSpool = shape({
  id: isInt(1),
  name: nullable(isString),
  code: nullable(isString),
  material: nullable(isString),
  color_name: nullable(isString),
  color_hex: nullable(isString),
  quantity_g: nullable(isNumber),
});
const isBridgeRunoutStateShape = shape({
  runout: nullable(
    shape({
      id: isString,
      job_id: isInt(1),
      request_id: nullable(isInt(1)),
      slot: isRunoutSlot,
      ran_out_at: isTime,
      percent: isNumber,
      layer: nullable(isAnyInt),
      waiting: isBoolean,
      slot_present: nullable(isBoolean),
      resume_blocked: isBoolean,
      filament: nullable(
        shape({
          filament_id: nullable(isString),
          material: nullable(isString),
          color_hex: nullable(isString),
        }),
      ),
      spool: nullable(isRunoutSpool),
      left_g: nullable(isNumber),
      question: isBoolean,
      empty: nullable(isBoolean),
      next: nullable(
        shape({
          slot: isRunoutSlot,
          by_itself: isBoolean,
          spool: nullable(isRunoutSpool),
          same_color: nullable(isBoolean),
        }),
      ),
      choose_spool: isBoolean,
      others: arrayOf(
        shape({
          slot: isRunoutSlot,
          material: nullable(isString),
          color_hex: nullable(isString),
          spool: nullable(isRunoutSpool),
          same_color: isBoolean,
        }),
      ),
    }),
  ),
});

/** The answer of `GET /api/runout`, also the live `runout` message (its `type` besides). */
export function isBridgeRunoutState(value: unknown): value is BridgeRunoutState {
  return isBridgeRunoutStateShape(value);
}

// --- The smart plug (AP-44) ---

const isPlugValue = nullable((value) => isNumber(value) && (value as number) >= 0);
const isPlugState = oneOf(BRIDGE_PLUG_STATES);
const isBridgePlugStatusShape = shape({
  configured: isBoolean,
  simulated: optional(isBoolean),
  broker_connected: isBoolean,
  bridge_online: nullable(isBoolean),
  available: nullable(isBoolean),
  state: nullable(isPlugState),
  power_w: isPlugValue,
  voltage_v: isPlugValue,
  current_a: isPlugValue,
  freq_hz: isPlugValue,
  state_at: nullable(isTime),
  state_stale: isBoolean,
  today_kwh: isPlugValue,
  energy_at: nullable(isTime),
  energy_stale: isBoolean,
  switch: shape({
    can_on: isBoolean,
    can_off: isBoolean,
    unavailable: optional(nullable(isOpenEnum)),
    off_hold: optional(isOpenEnum),
    off_warnings: optional(arrayOf(isOpenEnum)),
    off_refused: optional(nullable(isOpenEnum)),
    pending: optional(nullable(isPlugState)),
  }),
  auto_off: optional(
    shape({
      enabled: isBoolean,
      minutes: nullable(isInt(1)),
      due_at: nullable(isTime),
    }),
  ),
});

export function isBridgePlugStatus(value: unknown): value is BridgePlugStatus {
  return isBridgePlugStatusShape(value);
}

const isBridgePlugSwitchResultShape = shape({
  requested: isPlugState,
  followed: isBoolean,
  plug: isBridgePlugStatusShape,
});

export function isBridgePlugSwitchResult(value: unknown): value is BridgePlugSwitchResult {
  return isBridgePlugSwitchResultShape(value);
}

/** The plug of a live `plug` message (`{ type: "plug", plug }`), or `null` when it does not pass the guard. */
export function plugOfLiveMessage(message: unknown): BridgePlugStatus | null {
  const plug = isRecord(message) ? message.plug : undefined;
  return isBridgePlugStatus(plug) ? plug : null;
}

const isBridgeSlotAssignResultShape = shape({
  slot: isBridgeSlotShape,
  k_profile: nullable(
    shape({
      status: isOpenEnum,
      cali_idx: nullable(isAnyInt),
      name: nullable(isString),
      reason: nullable(isOpenEnum),
    }),
  ),
});

export function isBridgeSlotAssignResult(value: unknown): value is BridgeSlotAssignResult {
  return isBridgeSlotAssignResultShape(value);
}

const isBridgeSlotReleaseResultShape = (value: unknown) =>
  isBridgeSlotShape(value) &&
  optional(nullable(shape({ status: isOpenEnum, at: nullable(isTime) })))(
    (value as Record<string, unknown>).printer_reset,
  );

export function isBridgeSlotReleaseResult(value: unknown): value is BridgeSlotReleaseResult {
  return isBridgeSlotReleaseResultShape(value);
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
  /** The call goes through although the page closes meanwhile. */
  keepalive?: boolean;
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
    ...(options.keepalive && { keepalive: true }),
  } as const;
  try {
    let res: Response;
    try {
      res = await doFetch(settings.url + path, init);
    } catch (err) {
      if (timedOut) throw await noAnswer('timeout', settings);
      // Aborted by the caller (a query that is no longer needed): pass it on as it is.
      if (options.signal?.aborted) throw err;
      throw await noAnswer('network', settings);
    }

    if (res.status === 204) return undefined as T;
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      if (timedOut) throw await noAnswer('timeout', settings);
      data = null;
    }
    if (!res.ok) {
      const kind: BridgeErrorKind =
        res.status === 401 ? 'unauthorized' : res.status === 403 ? 'forbidden' : 'http';
      if (isBridgeErrorResponse(data)) throw errorOfBody(kind, res.status, data);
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

type BinaryRequestOptions = Omit<BridgeRequestOptions<unknown>, 'guard' | 'method' | 'body'> & {
  accept?: string;
  /** What this address serves never changes: the browser may keep it, whatever the bridge's `Cache-Control` says. */
  immutable?: boolean;
};

/** Fetches a binary asset (e.g. a job thumbnail PNG) from the bridge with the admin token. */
export function bridgeBlobRequest(
  settings: BridgeSettings,
  path: string,
  options: BinaryRequestOptions = {},
): Promise<Blob> {
  return bridgeBinaryRequest(settings, path, options, (res) => res.blob());
}

/**
 * Fetches binary data of unknown size (a slicing's preview) with the admin token, at most `maxBytes` of the body as
 * the browser hands it over – after its own `Content-Encoding` unpacking – read through a counting reader
 * (`readCapped`): above it the body is cancelled and a `BlpError` (`too_large`) thrown.
 */
export function bridgeBytesRequest(
  settings: BridgeSettings,
  path: string,
  options: BinaryRequestOptions & { maxBytes: number },
): Promise<Uint8Array> {
  return bridgeBinaryRequest(settings, path, options, (res) =>
    res.body ? readCapped(res.body, options.maxBytes) : Promise.resolve(new Uint8Array(0)),
  );
}

async function bridgeBinaryRequest<T>(
  settings: BridgeSettings,
  path: string,
  options: BinaryRequestOptions,
  read: (res: Response) => Promise<T>,
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: options.accept ?? 'image/png, */*',
    'Accept-Language': options.language ?? getLanguage(),
    Authorization: `Bearer ${settings.token}`,
  };

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? BRIDGE_TIMEOUT_MS);
  const abort = () => controller.abort();
  options.signal?.addEventListener('abort', abort);

  const doFetch = options.fetch ?? globalThis.fetch;
  // Else the browser's cache serves what the bridge allows. The cast: the Worker's types do not know the value.
  const init = {
    method: 'GET',
    ...(options.immutable && { cache: 'force-cache' as RequestInit['cache'] }),
    headers,
    mode: 'cors',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: controller.signal,
  } as const;
  try {
    let res: Response;
    try {
      res = await doFetch(settings.url + path, init);
    } catch (err) {
      if (timedOut) throw await noAnswer('timeout', settings);
      if (options.signal?.aborted) throw err;
      throw await noAnswer('network', settings);
    }

    if (!res.ok) {
      let data: unknown = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      const kind: BridgeErrorKind =
        res.status === 401 ? 'unauthorized' : res.status === 403 ? 'forbidden' : 'http';
      if (isBridgeErrorResponse(data)) {
        throw new BridgeError(kind, data.error.message, res.status, data.error.code, data.error.details);
      }
      throw new BridgeError(kind === 'http' ? 'invalid_response' : kind, `HTTP ${res.status}`, res.status);
    }
    // Read inside the time limit: a body that trickles counts as a timeout as well.
    return await read(res);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
  }
}

// --- Uploads (`POST /api/jobs`) ---------------------------------------------------------------------------------
//
// `fetch` cannot report how much of a request body is sent (a streamed body needs HTTP/2 and is missing in Safari
// and Firefox), so an upload goes through XMLHttpRequest, with the same headers, rules and errors as
// `bridgeRequest`. The browser sends no cookies (`withCredentials` false) and, cross-origin, only the app's origin as
// the referrer, which the bridge sees as `Origin` anyway. An upload has no fixed time limit (a large file over the
// phone network takes minutes): it fails when nothing moves for `BRIDGE_UPLOAD_STALL_MS`.

/** Bytes of an upload sent so far, as the browser reports them. */
export interface UploadProgress {
  loaded: number;
  /** Bytes of the whole request; 0 while the browser does not know it. */
  total: number;
}

/**
 * Time without any progress after which an upload counts as `timeout`; once the file is sent, the time the bridge
 * may take to read and parse it.
 */
export const BRIDGE_UPLOAD_STALL_MS = 60_000;

/** The part of XMLHttpRequest an upload uses: the browser's, or a fake in tests (they compile without the DOM). */
export interface UploadXhr {
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(body: FormData): void;
  abort(): void;
  withCredentials: boolean;
  readonly status: number;
  readonly responseText: string;
  readonly upload: {
    onprogress: ((event: { loaded: number; total: number; lengthComputable: boolean }) => void) | null;
    onload: (() => void) | null;
  };
  onload: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
}

export interface BridgeUploadOptions {
  /** Every progress event of the browser. */
  onProgress?: (progress: UploadProgress) => void;
  /** The browser has sent the whole request: the bridge reads the file now. */
  onSent?: () => void;
  /** Cancels the upload: an `AbortError`; once the file is sent, only the wait (`UploadUnconfirmedError`). */
  signal?: AbortSignal;
  /** Defaults to `BRIDGE_UPLOAD_STALL_MS`. */
  stallMs?: number;
  /** Defaults to the active language of the app. */
  language?: Language;
  /** For tests. */
  xhr?: () => UploadXhr;
}

function browserXhr(): UploadXhr {
  const Xhr = (globalThis as { XMLHttpRequest?: new () => UploadXhr }).XMLHttpRequest;
  if (!Xhr) throw new BridgeError('network', 'network');
  return new Xhr();
}

const uploadCancelled = () => new DOMException('The upload was cancelled.', 'AbortError');

/**
 * The whole file reached the bridge, but its answer did not: no answer in the stall time (`timeout`), the connection
 * broke (`network`), or the caller stopped waiting (`cancelled`). The bridge may have queued the job all the same,
 * so this is not "nothing was queued" – the caller sends the user to the queue rather than offering the same upload
 * again. Before the file is sent, a cancel is an `AbortError` and no answer a `BridgeError`: nothing was queued then.
 */
export class UploadUnconfirmedError extends Error {
  readonly reason: 'timeout' | 'network' | 'cancelled';

  constructor(reason: UploadUnconfirmedError['reason']) {
    super(`The bridge received the file but did not answer (${reason}).`);
    this.name = 'UploadUnconfirmedError';
    this.reason = reason;
  }
}

/** An answer of the bridge by the rules of `bridgeRequest`: its JSON, or the matching `BridgeError`. */
function readAnswer<T>(status: number, text: string, guard?: (value: unknown) => value is T): T {
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (status < 200 || status >= 300) {
    const kind: BridgeErrorKind = status === 401 ? 'unauthorized' : status === 403 ? 'forbidden' : 'http';
    if (isBridgeErrorResponse(data)) throw errorOfBody(kind, status, data);
    throw new BridgeError(kind === 'http' ? 'invalid_response' : kind, `HTTP ${status}`, status);
  }
  if (guard && !guard(data)) throw new BridgeError('invalid_response', 'invalid response', status);
  return data as T;
}

/**
 * A `multipart/form-data` POST to the bridge with progress (XMLHttpRequest). `path` starts with `/api/`. Two phases:
 * while the file is sent, a cancel, a stall or a lost connection means nothing arrived (`AbortError`, `BridgeError`);
 * once it is sent (`onSent`), the same events end in an `UploadUnconfirmedError`, since the bridge may act on it.
 */
export function bridgeUploadRequest<T>(
  settings: BridgeSettings,
  path: string,
  form: FormData,
  options: BridgeUploadOptions & { guard?: (value: unknown) => value is T } = {},
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(uploadCancelled());
      return;
    }
    const xhr = (options.xhr ?? browserXhr)();
    let settled = false;
    let sent = false;
    let stall: ReturnType<typeof setTimeout> | undefined;
    const cancelled = () => (sent ? new UploadUnconfirmedError('cancelled') : uploadCancelled());
    const onAbort = () => {
      finish(() => reject(cancelled()));
      xhr.abort();
    };
    function finish(done: () => void) {
      if (settled) return;
      settled = true;
      clearTimeout(stall);
      options.signal?.removeEventListener('abort', onAbort);
      done();
    }
    const watch = () => {
      clearTimeout(stall);
      stall = setTimeout(() => {
        finish(() =>
          sent
            ? reject(new UploadUnconfirmedError('timeout'))
            : void noAnswer('timeout', settings).then(reject),
        );
        xhr.abort();
      }, options.stallMs ?? BRIDGE_UPLOAD_STALL_MS);
    };

    options.signal?.addEventListener('abort', onAbort);
    xhr.open('POST', settings.url + path);
    xhr.withCredentials = false;
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.setRequestHeader('Accept-Language', options.language ?? getLanguage());
    xhr.setRequestHeader('Authorization', `Bearer ${settings.token}`);
    // No Content-Type: the browser writes it with the boundary of the form.
    const markSent = () => {
      if (sent) return;
      sent = true;
      options.onSent?.();
    };
    xhr.upload.onprogress = (event) => {
      watch();
      // The last progress event (all bytes out) comes before the upload's `load`: the bridge has the file from here,
      // also for a cancel issued inside this event.
      if (event.lengthComputable && event.total > 0 && event.loaded >= event.total) markSent();
      options.onProgress?.({ loaded: event.loaded, total: event.lengthComputable ? event.total : 0 });
    };
    xhr.upload.onload = () => {
      watch();
      markSent();
    };
    xhr.onload = () =>
      finish(() => {
        try {
          resolve(readAnswer(xhr.status, xhr.responseText, options.guard));
        } catch (err) {
          reject(err);
        }
      });
    // No answer: offline, not in the VPN, CORS, or the bridge refused the body early and closed the connection.
    // After the whole file went out, the bridge may have it all the same.
    xhr.onerror = () =>
      finish(() =>
        sent
          ? reject(new UploadUnconfirmedError('network'))
          : void noAnswer('network', settings).then(reject),
      );
    xhr.onabort = () => finish(() => reject(cancelled()));
    watch();
    xhr.send(form);
  });
}

/** What `POST /api/jobs` takes besides the file. */
export interface JobUpload {
  file: Blob;
  /** The file name the bridge keeps (it names the job). */
  filename: string;
  /** 1-based plate; required by the bridge when the file holds several sliced plates. */
  plate?: number;
  /** A print request of this app the job belongs to. */
  requestId?: number;
}

export type ReadOptions = Omit<BridgeRequestOptions<unknown>, 'guard' | 'method' | 'body'>;

/** A slot as the slot API addresses it. */
export interface SlotAddress {
  ams_id: number;
  tray_id: number;
}

const slotPath = (slot: SlotAddress) => `/api/slots/${slot.ams_id}/${slot.tray_id}`;

/**
 * Time limit of an assignment: the bridge waits up to 10 s for the printer to confirm the write, 5 s for the list of
 * K profiles and 10 s for the selection to be confirmed.
 */
export const SLOT_ASSIGN_TIMEOUT_MS = 40_000;
/** Linking goes through to the app (10 s per attempt on the bridge, a retry after a failure). */
export const SPOOL_LINK_TIMEOUT_MS = 35_000;

/**
 * The body of a release: the fingerprint the person saw (an older bridge sends none to give back) and the switch
 * "power off after the print" when the person was shown it; no body when neither applies.
 */
export function releaseRequestBody(
  fingerprint: string | undefined,
  powerOffAfter?: boolean,
  acknowledgeRunout?: boolean,
): BridgeReleaseRequest | undefined {
  const body: BridgeReleaseRequest = {};
  if (fingerprint) body.preflight_fingerprint = fingerprint;
  if (powerOffAfter !== undefined) body.power_off_after = powerOffAfter;
  if (acknowledgeRunout !== undefined) body.acknowledge_runout = acknowledgeRunout;
  return Object.keys(body).length > 0 ? body : undefined;
}

/**
 * Options of a release: the request's, the switch "power off after the print" (left out: unchanged), and the
 * run-out prompt (`acknowledgeRunout`: `false` asks the bridge to refuse a job expected to empty a spool with the
 * forecast, `true` after the person confirmed it; left out: released as before).
 */
export type ReleaseJobOptions = ReadOptions & { powerOffAfter?: boolean; acknowledgeRunout?: boolean };

/**
 * A bridge from before the run-out prompt (bruno-bridge before PR 134) refuses the unknown `acknowledge_runout`:
 * its release body is strict and answers 400 `validation_error`. The field is the only thing such a bridge has not
 * seen in the body, so the release goes again without it and behaves as it did before the prompt.
 */
function refusedRunoutField(error: unknown): boolean {
  return error instanceof BridgeError && error.status === 400 && error.code === 'validation_error';
}

/** The routes of the bridge the app uses so far. */
export const bridgeApi = {
  /** Cheap and token-checked: accepts every kind of token of the bridge (admin, panel, slicer). */
  health: (settings: BridgeSettings, options: Omit<BridgeRequestOptions<BridgeHealth>, 'guard'> = {}) =>
    bridgeRequest<BridgeHealth>(settings, '/api/health', { ...options, guard: isBridgeHealth }),
  /** The printer snapshot; tokens admin and panel (the slicer's gets 403). */
  printer: async (settings: BridgeSettings, options: ReadOptions = {}): Promise<PrinterSnapshot> =>
    parsePrinterSnapshot(await bridgeRequest<unknown>(settings, '/api/printer', options)),
  /** A single-use ticket for the live WebSocket (`GET /api/printer/live?ticket=…`); tokens admin and panel. */
  liveTicket: (settings: BridgeSettings, options: ReadOptions = {}) =>
    bridgeRequest<LiveTicket>(settings, '/api/printer/live/ticket', {
      ...options,
      method: 'POST',
      guard: isLiveTicket,
    }),
  /** Whether the bridge offers the camera (`GET /api/camera`); a bridge from before the camera answers 404. */
  camera: (settings: BridgeSettings, options: ReadOptions = {}) =>
    bridgeRequest<BridgeCameraStatus>(settings, '/api/camera', { ...options, guard: isBridgeCameraStatus }),
  /**
   * A single-use ticket for the camera's WebSocket (`GET /api/camera/live?ticket=…`); 503 without a camera.
   * `viewing`: who is about to watch; a bridge from before the viewers' badge ignores it.
   */
  cameraTicket: (
    settings: BridgeSettings,
    { viewing, ...options }: ReadOptions & { viewing?: BridgeCameraViewing } = {},
  ) =>
    bridgeRequest<LiveTicket>(settings, '/api/camera/live/ticket', {
      ...options,
      method: 'POST',
      body: viewing,
      guard: isLiveTicket,
    }),
  /** This page still shows the camera's picture; 404 from a bridge from before the viewers' badge. */
  cameraViewing: (settings: BridgeSettings, viewing: BridgeCameraViewing, options: ReadOptions = {}) =>
    bridgeRequest<void>(settings, '/api/camera/viewing', { ...options, method: 'POST', body: viewing }),
  /** It no longer does; sent also while the page closes. */
  cameraViewingEnd: (settings: BridgeSettings, viewing: { viewer_id: string }, options: ReadOptions = {}) =>
    bridgeRequest<void>(settings, '/api/camera/viewing/end', {
      ...options,
      method: 'POST',
      body: viewing,
      keepalive: true,
    }),
  /** Queue overview: plate status, scheduler decision and all jobs (`GET /api/queue`). */
  queue: (settings: BridgeSettings, options: ReadOptions = {}) =>
    bridgeRequest<BridgeQueueOverview>(settings, '/api/queue', { ...options, guard: isBridgeQueueOverview }),
  /** One bridge job (`GET /api/jobs/{id}`). */
  job: (settings: BridgeSettings, id: number, options: ReadOptions = {}) =>
    bridgeRequest<BridgeJob>(settings, `/api/jobs/${id}`, { ...options, guard: isBridgeJob }),
  /**
   * Uploads a sliced `.gcode.3mf` into the queue (`POST /api/jobs`, admin token only): the bridge parses it and
   * queues it on hold with its pre-flight pending, which the bridge runs by itself once it sees the printer. Refused
   * with the bridge's message: too large (413), not a sliced file or another plate needed (400).
   */
  uploadJob: (settings: BridgeSettings, upload: JobUpload, options: BridgeUploadOptions = {}) => {
    const form = new FormData();
    if (upload.plate !== undefined) form.append('plate', String(upload.plate));
    if (upload.requestId !== undefined) form.append('request_id', String(upload.requestId));
    form.append('file', upload.file, upload.filename);
    return bridgeUploadRequest<BridgeJob>(settings, '/api/jobs', form, { ...options, guard: isBridgeJob });
  },
  /**
   * Authenticated PNG thumbnail of a job (`GET /api/jobs/{id}/thumbnail`). `version` is the job's `thumbnail_version`:
   * it goes into the address, where a picture never changes, so the browser may keep it although the bridge wants to
   * be asked every time. Without one (an older bridge) its `max-age` counts.
   */
  jobThumbnail: (
    settings: BridgeSettings,
    id: number,
    version: string | null | undefined,
    options: ReadOptions = {},
  ) =>
    bridgeBlobRequest(
      settings,
      `/api/jobs/${id}/thumbnail${version ? `?v=${encodeURIComponent(version)}` : ''}`,
      version ? { ...options, immutable: true } : options,
    ),
  /**
   * Releases a queued job whose pre-flight passed (`POST /api/jobs/{id}/release`), for the pre-flight result the
   * person saw: `fingerprint` is the job's `preflight_fingerprint` from the same job object the chips and warnings
   * were drawn from. The bridge refuses (409, with the job as it is now in `BridgeError.job`) when its fresh check
   * no longer stands for it. Without a fingerprint (an older bridge) no body, as before. `powerOffAfter` goes with
   * it only when given: the person saw the switch (a plug, and a bridge whose jobs carry the field).
   * `acknowledgeRunout` (to-do `release-runout-prompt`): with `false` a job expected to empty a spool comes back as a
   * 409 whose `BridgeError.runout` holds the forecast; a bridge from before the prompt refuses the field (400) and
   * the release goes again without it, as before.
   */
  releaseJob: async (
    settings: BridgeSettings,
    id: number,
    fingerprint: string | undefined,
    { powerOffAfter, acknowledgeRunout, ...options }: ReleaseJobOptions = {},
  ): Promise<BridgeJob> => {
    const send = (acknowledge: boolean | undefined) =>
      bridgeRequest<BridgeJob>(settings, `/api/jobs/${id}/release`, {
        ...options,
        method: 'POST',
        body: releaseRequestBody(fingerprint, powerOffAfter, acknowledge),
        guard: isBridgeJob,
      });
    if (acknowledgeRunout === undefined) return send(undefined);
    try {
      return await send(acknowledgeRunout);
    } catch (error) {
      if (!refusedRunoutField(error)) throw error;
      return send(undefined);
    }
  },
  /**
   * Switches "power off after the print" of a job that has not ended, also while it prints
   * (`PUT /api/jobs/{id}/power-off-after`, admin token); 409 with the bridge's text for an ended job.
   */
  setJobPowerOffAfter: (settings: BridgeSettings, id: number, value: boolean, options: ReadOptions = {}) =>
    bridgeRequest<BridgeJob>(settings, `/api/jobs/${id}/power-off-after`, {
      ...options,
      method: 'PUT',
      body: { value } satisfies BridgeJobPowerOffAfterRequest,
      guard: isBridgeJob,
    }),
  /** Puts a queued job back on hold (`POST /api/jobs/{id}/hold`). */
  holdJob: (settings: BridgeSettings, id: number, options: ReadOptions = {}) =>
    bridgeRequest<BridgeJob>(settings, `/api/jobs/${id}/hold`, {
      ...options,
      method: 'POST',
      guard: isBridgeJob,
    }),
  /** Cancels an active job (`POST /api/jobs/{id}/cancel`). */
  cancelJob: (settings: BridgeSettings, id: number, options: ReadOptions = {}) =>
    bridgeRequest<BridgeJob>(settings, `/api/jobs/${id}/cancel`, {
      ...options,
      method: 'POST',
      guard: isBridgeJob,
    }),
  /** Queues an ended job again as a new job on hold (`POST /api/jobs/{id}/requeue`). */
  requeueJob: (settings: BridgeSettings, id: number, options: ReadOptions = {}) =>
    bridgeRequest<BridgeJob>(settings, `/api/jobs/${id}/requeue`, {
      ...options,
      method: 'POST',
      guard: isBridgeJob,
    }),
  /** Moves a queued job (`POST /api/jobs/{id}/move`). */
  moveJob: (settings: BridgeSettings, id: number, to: BridgeJobMove, options: ReadOptions = {}) =>
    bridgeRequest<BridgeJob>(settings, `/api/jobs/${id}/move`, {
      ...options,
      method: 'POST',
      body: { to },
      guard: isBridgeJob,
    }),
  /** Deletes a queued or ended job (`DELETE /api/jobs/{id}`). */
  deleteJob: (settings: BridgeSettings, id: number, options: ReadOptions = {}) =>
    bridgeRequest<void>(settings, `/api/jobs/${id}`, { ...options, method: 'DELETE' }),
  /** Re-runs the release pre-flight check against the live printer (`POST /api/jobs/{id}/preflight`). */
  checkJobPreflight: (settings: BridgeSettings, id: number, options: ReadOptions = {}) =>
    bridgeRequest<BridgeJob>(settings, `/api/jobs/${id}/preflight`, {
      ...options,
      method: 'POST',
      guard: isBridgeJob,
    }),
  /**
   * Takes another spool for a filament of a job on hold (`PATCH /api/jobs/{id}`), as a person chose it from the
   * `substitutes` of `spool_not_loaded`: the bridge runs the pre-flight with it and answers with the job, still on hold.
   */
  takeJobSpool: (
    settings: BridgeSettings,
    id: number,
    { filamentId, spoolId }: { filamentId: number; spoolId: number },
    options: ReadOptions = {},
  ) =>
    bridgeRequest<BridgeJob>(settings, `/api/jobs/${id}`, {
      ...options,
      method: 'PATCH',
      body: { filament_spools: [{ filament_id: filamentId, spool_id: spoolId }] },
      guard: isBridgeJob,
    }),
  /** Current plate status (`GET /api/plate`). */
  plate: (settings: BridgeSettings, options: ReadOptions = {}) =>
    bridgeRequest<BridgePlateStatus>(settings, '/api/plate', { ...options, guard: isBridgePlateStatus }),
  /** Confirms the build plate is empty (`POST /api/plate/confirm`). */
  confirmPlate: (settings: BridgeSettings, outcome?: BridgePrintOutcome, options: ReadOptions = {}) =>
    bridgeRequest<BridgePlateStatus>(settings, '/api/plate/confirm', {
      ...options,
      method: 'POST',
      body: outcome ? { outcome } : {},
      guard: isBridgePlateStatus,
    }),
  /** Sets the build plate currently on the bed without touching plate clearance (`PUT /api/plate/type`). */
  setPlateType: (settings: BridgeSettings, type: PlateType | null, options: ReadOptions = {}) =>
    bridgeRequest<BridgePlateStatus>(settings, '/api/plate/type', {
      ...options,
      method: 'PUT',
      body: { type },
      guard: isBridgePlateStatus,
    }),
  /** Lets the printer go on after a recoverable warning pause such as a plate warning (`POST /api/printer/ignore`);
   * answers once the printer reports printing again. */
  ignorePrinterWarning: (settings: BridgeSettings, options: ReadOptions = {}) =>
    bridgeRequest<PrinterControlResult>(settings, '/api/printer/ignore', {
      ...options,
      timeoutMs: options.timeoutMs ?? BRIDGE_IGNORE_TIMEOUT_MS,
      method: 'POST',
      guard: isPrinterControlResult,
    }),
  /** Pauses the running print (`POST /api/printer/pause`); answers once the printer reports `paused`. */
  pausePrint: (settings: BridgeSettings, options: ReadOptions = {}) =>
    bridgeRequest<PrinterControlResult>(settings, '/api/printer/pause', {
      timeoutMs: BRIDGE_CONTROL_TIMEOUT_MS,
      ...options,
      method: 'POST',
      guard: isPrinterControlResult,
    }),
  /** Resumes a paused print (`POST /api/printer/resume`); after a plate warning the printer checks the plate again. */
  resumePrint: (settings: BridgeSettings, options: ReadOptions = {}) =>
    bridgeRequest<PrinterControlResult>(settings, '/api/printer/resume', {
      timeoutMs: BRIDGE_CONTROL_TIMEOUT_MS,
      ...options,
      method: 'POST',
      guard: isPrinterControlResult,
    }),
  /** Stops the active print (`POST /api/printer/stop`); a job of the queue it stops ends as cancelled. */
  stopPrint: (settings: BridgeSettings, options: ReadOptions = {}) =>
    bridgeRequest<PrinterControlResult>(settings, '/api/printer/stop', {
      timeoutMs: BRIDGE_CONTROL_TIMEOUT_MS,
      ...options,
      method: 'POST',
      guard: isPrinterControlResult,
    }),
  /** Sets the speed level of the active print (`POST /api/printer/speed`, admin token only). */
  setSpeed: (settings: BridgeSettings, level: SpeedLevel, options: ReadOptions = {}) =>
    bridgeRequest<SpeedControlResult>(settings, '/api/printer/speed', {
      timeoutMs: BRIDGE_CONTROL_TIMEOUT_MS,
      ...options,
      method: 'POST',
      body: { level } satisfies SetSpeedRequest,
      guard: isSpeedControlResult,
    }),
  /** Switches the chamber light (`POST /api/printer/light`). */
  setLight: (settings: BridgeSettings, on: boolean, options: ReadOptions = {}) =>
    bridgeRequest<LightControlResult>(settings, '/api/printer/light', {
      timeoutMs: BRIDGE_CONTROL_TIMEOUT_MS,
      ...options,
      method: 'POST',
      body: { on } satisfies SetLightRequest,
      guard: isLightControlResult,
    }),
  /** Sets a heater's target (`POST /api/printer/temperature`, admin token); 0 switches it off. */
  setTemperature: (settings: BridgeSettings, heater: Heater, target: number, options: ReadOptions = {}) =>
    bridgeRequest<TemperatureControlResult>(settings, '/api/printer/temperature', {
      timeoutMs: BRIDGE_CONTROL_TIMEOUT_MS,
      ...options,
      method: 'POST',
      body: { heater, target } satisfies SetTemperatureRequest,
      guard: isTemperatureControlResult,
    }),
  /** Sets the part cooling fan in steps of 10 % (`POST /api/printer/fan`, admin token). */
  setFan: (settings: BridgeSettings, percent: number, options: ReadOptions = {}) =>
    bridgeRequest<FanControlResult>(settings, '/api/printer/fan', {
      timeoutMs: BRIDGE_CONTROL_TIMEOUT_MS,
      ...options,
      method: 'POST',
      body: { fan: 'part', percent } satisfies SetFanRequest,
      guard: isFanControlResult,
    }),
  /** Switches the air duct mode (`POST /api/printer/airduct`, admin token); not offered while its names are
   * unconfirmed (`AIRDUCT_CONTROL`). */
  setAirduct: (settings: BridgeSettings, mode: AirductMode, options: ReadOptions = {}) =>
    bridgeRequest<AirductControlResult>(settings, '/api/printer/airduct', {
      timeoutMs: BRIDGE_CONTROL_TIMEOUT_MS,
      ...options,
      method: 'POST',
      body: { mode } satisfies SetAirductRequest,
      guard: isAirductControlResult,
    }),
  /** Loads an AMS slot into the empty extruder (`POST /api/printer/load`, admin token): 202 once it has begun. */
  loadFilament: (settings: BridgeSettings, slot: SlotAddress, options: ReadOptions = {}) =>
    bridgeRequest<FilamentChangeResult>(settings, '/api/printer/load', {
      timeoutMs: BRIDGE_CONTROL_TIMEOUT_MS,
      ...options,
      method: 'POST',
      body: { ams_id: slot.ams_id, tray_id: slot.tray_id } satisfies LoadFilamentRequest,
      guard: isFilamentChangeResult,
    }),
  /** Unloads the loaded AMS slot (`POST /api/printer/unload`, admin token): 202 once it has begun. */
  unloadFilament: (settings: BridgeSettings, options: ReadOptions = {}) =>
    bridgeRequest<FilamentChangeResult>(settings, '/api/printer/unload', {
      timeoutMs: BRIDGE_CONTROL_TIMEOUT_MS,
      ...options,
      method: 'POST',
      guard: isFilamentChangeResult,
    }),
  /** Scans the plate with the printer's camera while idle and the plate is clear (`POST /api/plate/detect`): the
   * printer homes and moves the bed. Sets the plate type when the marker is recognised. */
  detectPlate: (settings: BridgeSettings, options: ReadOptions = {}) =>
    bridgeRequest<DetectPlateResult>(settings, '/api/plate/detect', {
      ...options,
      timeoutMs: options.timeoutMs ?? BRIDGE_DETECT_TIMEOUT_MS,
      method: 'POST',
      guard: isDetectPlateResult,
    }),
  /** The run-out of the print that runs (`GET /api/runout`); an older bridge answers 404. */
  runout: (settings: BridgeSettings, options: ReadOptions = {}) =>
    bridgeRequest<BridgeRunoutState>(settings, '/api/runout', { ...options, guard: isBridgeRunoutState }),
  /** "Was the spool empty?" (`PUT /api/runout/answer`): changeable until the print ends, then 409. */
  answerRunout: (settings: BridgeSettings, id: string, empty: boolean, options: ReadOptions = {}) =>
    bridgeRequest<BridgeRunoutState>(settings, '/api/runout/answer', {
      ...options,
      method: 'PUT',
      body: { id, empty },
      guard: isBridgeRunoutState,
    }),
  /** The printer's smart plug (`GET /api/plug`; admin token). A bridge without one answers `configured: false`, an
   * older bridge 404. */
  plug: (settings: BridgeSettings, options: ReadOptions = {}) =>
    bridgeRequest<BridgePlugStatus>(settings, '/api/plug', { ...options, guard: isBridgePlugStatus }),
  /**
   * Switches the plug (`POST /api/plug/switch`). The bridge waits up to 5 s for the plug to follow (200), otherwise
   * it answers 202 with the switch published; 409 `plug.off_needs_emergency` for an off without `emergency: true`
   * while the printer prints, 503 when the plug cannot be switched – the plug's code in `details[0].path`, the text
   * in the message. `emergency` is sent only when true.
   */
  switchPlug: (settings: BridgeSettings, request: BridgePlugSwitchRequest, options: ReadOptions = {}) =>
    bridgeRequest<BridgePlugSwitchResult>(settings, '/api/plug/switch', {
      timeoutMs: 15_000,
      ...options,
      method: 'POST',
      body: (request.emergency
        ? { state: request.state, emergency: true }
        : { state: request.state }) satisfies BridgePlugSwitchRequest,
      guard: isBridgePlugSwitchResult,
    }),
  /** The spools in the AMS slots and the external holder (`GET /api/slots`; tokens admin and panel). */
  slots: (settings: BridgeSettings, options: ReadOptions = {}) =>
    bridgeRequest<BridgeSlotList>(settings, '/api/slots', { ...options, guard: isBridgeSlotList }),
  /**
   * Puts a spool into a slot (`PUT /api/slots/{ams_id}/{tray_id}`): the bridge writes the slot, waits for the
   * printer to confirm it and selects the K profile – several seconds, so the time limit is longer.
   */
  assignSlot: (settings: BridgeSettings, slot: SlotAddress, spoolId: number, options: ReadOptions = {}) =>
    bridgeRequest<BridgeSlotAssignResult>(settings, slotPath(slot), {
      timeoutMs: SLOT_ASSIGN_TIMEOUT_MS,
      ...options,
      method: 'PUT',
      body: { spool_id: spoolId },
      guard: isBridgeSlotAssignResult,
    }),
  /**
   * Forgets the spool of a slot (`DELETE /api/slots/{ams_id}/{tray_id}`). Nothing goes to the printer for an AMS slot;
   * the external holder is also reset to empty at the printer, which takes up to about 10 s (`printer_reset`).
   */
  releaseSlot: (settings: BridgeSettings, slot: SlotAddress, options: ReadOptions = {}) =>
    bridgeRequest<BridgeSlotReleaseResult>(settings, slotPath(slot), {
      timeoutMs: SLOT_ASSIGN_TIMEOUT_MS,
      ...options,
      method: 'DELETE',
      guard: isBridgeSlotReleaseResult,
    }),
  /**
   * Asks the bridge to read the app's spools into its copy now (`POST /api/app-access/refresh`; tokens admin and
   * panel): sent after this app changed a filament spool (lib/bridgeSpoolHint.ts), so the panel and the slots show
   * the new values at once. A newer bridge follows a refresh under way with one more; an older one joins it. The
   * answer (the bridge's app access state) is not read.
   */
  refreshSpools: (settings: BridgeSettings, options: ReadOptions = {}) =>
    bridgeRequest<unknown>(settings, '/api/app-access/refresh', { ...options, method: 'POST' }),
  /** The bridge's copy of the app's spools (`GET /api/spools`), by name; answers without the app. */
  spools: (settings: BridgeSettings, query = '', options: ReadOptions = {}) => {
    const params = new URLSearchParams({ limit: String(BRIDGE_SPOOL_LIMIT) });
    if (query.trim()) params.set('q', query.trim());
    return bridgeRequest<BridgeSpoolList>(settings, `/api/spools?${params.toString()}`, {
      ...options,
      guard: isBridgeSpoolList,
    });
  },
  /**
   * Gives a spool of the app the spool ID of an original Bambu spool (`POST /api/spools/{id}/link`); the bridge then
   * assigns it to the slot that holds that spool by itself. It refuses (409) a spool that has another ID; its `replace`
   * is never sent: an ID is removed on the spool's page first.
   */
  linkBambuSpool: (settings: BridgeSettings, spoolId: number, trayUuid: string, options: ReadOptions = {}) =>
    bridgeRequest<BridgeSpool>(settings, `/api/spools/${spoolId}/link`, {
      timeoutMs: SPOOL_LINK_TIMEOUT_MS,
      ...options,
      method: 'POST',
      body: { bambu_tray_uuid: trayUuid },
      guard: isBridgeSpool,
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
  if (error.localNetwork === 'denied') {
    return { title: b.errors.localNetworkDenied, hints: [b.hints.allowInSettings] };
  }
  if (error.localNetwork === 'prompt') {
    // The browser asks only once it finds the bridge: with the VPN off there is no prompt to answer.
    return {
      title: b.errors.localNetworkPrompt,
      hints: [b.hints.allowInPrompt, b.hints.network, b.hints.running],
    };
  }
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
export type BridgeStatus = 'unconfigured' | 'checking' | 'connected' | 'token' | 'blocked' | 'unreachable';

/** The status after a failed call. */
export function failedStatus(error: unknown): BridgeStatus {
  if (!(error instanceof BridgeError)) return 'unreachable';
  if (error.localNetwork) return 'blocked';
  return error.kind === 'unauthorized' || error.kind === 'forbidden' ? 'token' : 'unreachable';
}

/** The status from the settings and the last health check (`error` of the check, if it failed). */
export function bridgeStatus(
  configured: boolean,
  health: BridgeHealth | undefined,
  error: unknown,
): BridgeStatus {
  if (!configured) return 'unconfigured';
  if (error) return failedStatus(error);
  return health ? 'connected' : 'checking';
}
