// What the app uses of the bridge's API (`bruno-bridge`, its contract is `GET /api/openapi.json` there): only the
// shapes the client reads today, kept minimal on purpose. The bridge answers in snake_case JSON and every error as
// `{ "error": { "code", "message", "details"? } }`, the message in the language of `Accept-Language`.
//
// The admin's browser calls the bridge directly (umbrella repo, docs/DECISIONS.md E3); the Worker never does. The
// client imports the types only (zod stays out of the bundle) and checks the answers with small guards
// (client/api/bridge.ts); the tests check those guards against these schemas.
//
// The printer snapshot mirrors `PrinterSnapshot` of the bridge (bruno-bridge, src/shared/printer.ts): the app's own
// copy, kept in step by hand (its fixed values are in ./printer.ts, which the client may import at run time). The
// bridge raises `schema_version` with every change an existing reader could misread.

import { z } from 'zod';
import {
  BRIDGE_JOB_MOVES,
  type BridgeKProfileReason,
  type BridgeKProfileStatus,
  type BridgeSlotSource,
  type BridgeSlotStaleReason,
  BRIDGE_PLUG_STATES,
  type BridgePlugOffHold,
  type BridgePlugOffWarning,
  type BridgePlugUnavailableReason,
  BRIDGE_PRINT_OUTCOMES,
  FILAMENT_COLOR_HEX,
  type BridgeFailureReason,
  type BridgeHoldReason,
  type BridgeJobStatus,
  type BridgePreflightPhase,
  type BridgePreflightScope,
  type BridgePreflightState,
  type BridgePrintOutcome,
  type BridgeWaitReason,
  type FirmwareStatus,
  type PrinterPhase,
  type PrinterStageName,
  type PrinterState,
  PLATE_STATES,
  PLATE_TYPES,
  PRINTER_SNAPSHOT_VERSION,
  PRINTER_SOURCES,
  PRINTER_STATES,
  SPEED_LEVELS,
  AIRDUCT_MODES,
  HEATERS,
  type AirductMode,
  type SpeedLevel,
} from './printer';

/** `code` stays a string: the bridge may add codes (today not_found, validation_error, conflict, unauthorized,
 * forbidden, internal). */
export const BridgeErrorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  }),
});
export type BridgeErrorResponse = z.infer<typeof BridgeErrorResponseSchema>;

/** `GET /api/health`: the bridge is running. Says nothing about the printer. Accepts every kind of token. */
export const BridgeHealthSchema = z.object({
  status: z.literal('ok'),
  version: z.string(),
  mock_hardware: z.boolean(),
  /** This bridge can slice (AP-60); absent on older bridges. */
  slicing: z.boolean().optional(),
});
export type BridgeHealth = z.infer<typeof BridgeHealthSchema>;

/** `POST /api/printer/live/ticket`: a single-use ticket (30 s) that opens the WebSocket `GET /api/printer/live`. */
export const LiveTicketSchema = z.object({
  ticket: z.string().min(1),
  expires_at: z.string().min(1),
  expires_in_seconds: z.number().int().positive(),
});
export type LiveTicket = z.infer<typeof LiveTicketSchema>;

/**
 * `GET /api/camera` (tokens admin, panel and slicer): whether the bridge offers the printer's camera through its
 * relay `GET /api/camera/live`. Says what is set up, not whether a picture comes through right now. The ticket of
 * the camera's WebSocket (`POST /api/camera/live/ticket`, 503 without a camera) has the shape of `LiveTicket`.
 */
export const BridgeCameraStatusSchema = z.object({ available: z.boolean() });
export type BridgeCameraStatus = z.infer<typeof BridgeCameraStatusSchema>;

/**
 * What the app says of itself while it shows the camera's picture directly from the bridge: with the ticket of the
 * camera's WebSocket and every 15 s to `POST /api/camera/viewing` (tokens admin and slicer; ended with
 * `POST /api/camera/viewing/end` and the `viewer_id`). For the touch panel's badge "who watches"; the bridge keeps it
 * in memory only.
 */
export interface BridgeCameraViewing {
  /** A random id for each picture that is started, the same in all its reports. */
  viewer_id: string;
  /** `user:<id>`, as in `camera.viewers` of the control channel (./realtimeCamera.ts), and the name. */
  person: { id: string; name: string } | null;
  /** For how long it has been watched already: keeps the start across a restart of the bridge. */
  watching_seconds: number;
}

// --- The printer snapshot (`GET /api/printer`, tokens admin and panel) ---
//
// What the bridge knows about the printer right now. Every value the bridge does not know is `null` – the app shows
// it as unknown, never as 0. Times are ISO 8601 in UTC. Provisional on the bridge's side until its state model is
// built against the real printer: fields may be added (the app ignores them), and a change an existing reader could
// misread raises `schema_version`; the app then shows that the bridge speaks a newer version instead of guessing.

const isoTime = z.string().min(1);

/** Degrees Celsius; `target` 0 means the heater is off. */
export const TemperatureSchema = z.object({
  current: z.number().nullable(),
  target: z.number().nullable(),
});
export type Temperature = z.infer<typeof TemperatureSchema>;

const filamentFields = {
  present: z.boolean().nullable(),
  material: z.string().nullable(),
  name: z.string().nullable(),
  /** `#RRGGBB`, or `#RRGGBBAA` with an alpha value, upper case. */
  color_hex: z.string().regex(FILAMENT_COLOR_HEX).nullable(),
  /** Only a Bambu spool reports it. */
  remain_percent: z.number().int().min(0).max(100).nullable(),
  bambu_spool: z.boolean().nullable(),
  in_use: z.boolean(),
};

export const AmsTraySchema = z.object({
  /** Slot of the unit, counted from 0. */
  slot: z.number().int().min(0),
  ...filamentFields,
  /** The AMS reads the spool in this slot (its tag, after an insert): until it ends the filament fields say nothing
   * about it. Present only while it reads; added after schema_version 1. */
  reading: z.literal(true).optional(),
});
export type AmsTray = z.infer<typeof AmsTraySchema>;

export const ExternalSpoolSchema = z.object(filamentFields);
export type ExternalSpool = z.infer<typeof ExternalSpoolSchema>;

/**
 * What an AMS unit reports about drying (AP-46; the AMS 2 Pro dries its filament, also while the printer prints). Read
 * `filament`, `temperature_c` and `duration_hours` as the current run only while `active`; each `null` while
 * unknown. `reason_codes` are not decoded: carried, never shown.
 */
export const AmsDryingSchema = z.object({
  /** The unit dries: its countdown is above 0. */
  active: z.boolean(),
  /** The filament the run was started for, e.g. "PETG". */
  filament: z.string().nullable(),
  temperature_c: z.number().nullable(),
  duration_hours: z.number().nullable(),
  /** Minutes left of the run; 0 when not drying. */
  remaining_minutes: z.number().int().min(0).nullable(),
  reason_codes: z.array(z.number().int()),
});
export type AmsDrying = z.infer<typeof AmsDryingSchema>;

export const AmsUnitSchema = z.object({
  /** The first AMS is 0. */
  id: z.number().int().min(0),
  humidity_percent: z.number().min(0).max(100).nullable(),
  temperature: z.number().nullable(),
  firmware: z.string().nullable(),
  /** Whether the unit dries its filament, and the run; `null` when it reports nothing about drying. Added after
   * schema_version 1. */
  drying: AmsDryingSchema.nullable().optional(),
  trays: z.array(AmsTraySchema),
});
export type AmsUnit = z.infer<typeof AmsUnitSchema>;

export const PrinterJobSchema = z.object({
  name: z.string().nullable(),
  /** Plate of the file, counted from 1. */
  plate: z.number().int().min(1).nullable(),
  progress_percent: z.number().int().min(0).max(100).nullable(),
  layer_current: z.number().int().min(0).nullable(),
  layer_total: z.number().int().min(0).nullable(),
  remaining_minutes: z.number().int().min(0).nullable(),
  started_at: isoTime.nullable(),
});
export type PrinterJob = z.infer<typeof PrinterJobSchema>;

export const PrinterConnectionSchema = z.object({
  /** The bridge has a working connection to the printer. */
  reachable: z.boolean(),
  /** Since when `reachable` has its current value. */
  since: isoTime.nullable(),
  last_report_at: isoTime.nullable(),
});
export type PrinterConnection = z.infer<typeof PrinterConnectionSchema>;

/**
 * What the printer is doing within a print (`stg_cur`): `code` the printer's number, `name` one of
 * `PRINTER_STAGES` or a name a newer bridge added (any non-empty string), `label` the bridge's words for it in the
 * language of the request ("Unknown stage (99)" for an `unknown` one). `phase` (one of `PRINTER_PHASES` or a phase a
 * newer bridge added) and its words `phase_label` came later: absent on older bridges.
 */
export const PrinterStageSchema = z.object({
  code: z.number().int(),
  name: z.string().min(1) as unknown as z.ZodType<PrinterStageName | (string & {})>,
  label: z.string(),
  phase: (z.string().min(1) as unknown as z.ZodType<PrinterPhase | (string & {})>).optional(),
  phase_label: z.string().optional(),
});
export type PrinterStage = z.infer<typeof PrinterStageSchema>;

const fanPercent = z.number().int().min(0).max(100).nullable();

/** The fans in percent (0 off); each `null` while unknown. */
export const PrinterFansSchema = z.object({
  part_cooling_percent: fanPercent,
  chamber_percent: fanPercent,
  heatbreak_percent: fanPercent,
});
export type PrinterFans = z.infer<typeof PrinterFansSchema>;

const cameraCheck = z.boolean().nullable();

/** The switches of the printer's own camera checks, as the printer names them; each `null` while it does not say. */
export const PrinterCameraChecksSchema = z.object({
  /** Watches for spaghetti, a print that failed in the air. */
  spaghetti_detector: cameraCheck,
  /** The printer pauses by itself when a check finds something. */
  print_halt: cameraCheck,
  /** `medium` in every report seen; other words are shown as they come. */
  halt_print_sensitivity: z.string().nullable(),
  printing_monitor: cameraCheck,
  first_layer_inspector: cameraCheck,
  buildplate_marker_detector: cameraCheck,
});
export type PrinterCameraChecks = z.infer<typeof PrinterCameraChecksSchema>;

/** `tested_on` is a date, `YYYY-MM-DD`. */
export const FirmwareCheckSchema = z.object({
  status: z.string().min(1) as unknown as z.ZodType<FirmwareStatus | (string & {})>,
  tested: z.string(),
  tested_on: z.string(),
});
export type FirmwareCheck = z.infer<typeof FirmwareCheckSchema>;

export const PlateInfoSchema = z.object({
  /** `clear` only after a person confirmed it; `unknown` after a start of the bridge. */
  state: z.enum(PLATE_STATES),
  since: isoTime,
  /** The plate type a person set; `null` until set. */
  type: z.string().nullable(),
});
export type PlateInfo = z.infer<typeof PlateInfoSchema>;

export const PrinterSnapshotSchema = z.object({
  schema_version: z.literal(PRINTER_SNAPSHOT_VERSION),
  generated_at: isoTime,
  source: z.enum(PRINTER_SOURCES),
  connection: PrinterConnectionSchema,
  /** `unknown` while the printer is unreachable (the other fields keep their last values). */
  state: z.enum(PRINTER_STATES),
  /** The current print, or the last one while `finished` or `failed`. */
  job: PrinterJobSchema.nullable(),
  temperatures: z.object({
    nozzle: TemperatureSchema,
    bed: TemperatureSchema,
    /** `null` when the printer reports no chamber value. */
    chamber: TemperatureSchema.nullable(),
  }),
  ams: z.array(AmsUnitSchema),
  /** `null` when the printer does not report it. */
  external_spool: ExternalSpoolSchema.nullable(),
  plate: PlateInfoSchema,
  firmware: z.object({
    printer: z.string().nullable(),
    /** Whether the printer runs the firmware the bridge was tested with. Informs, refuses nothing. Added after
     * schema_version 1. */
    check: FirmwareCheckSchema.optional(),
  }),
  usb_stick: z.boolean().nullable(),
  door_open: z.boolean().nullable(),
  // Added after schema_version 1 (optional: absent on older bridges).
  /** The active non-zero Bambu `print_error` code (the plate warnings: `PRINT_ERROR_*` in ./printer.ts); `null`
   * when there is none. */
  print_error: z.number().int().min(0).nullable().optional(),
  /** What `print_error` means, in the language of the request; `null` without one or when the bridge has no text for
   * it (the code stands alone then). */
  print_error_message: z.string().nullable().optional(),
  /** The plate marker the camera read last (`"P0101"`, `"00000"` unread); refreshed only by a print start or a plate
   * scan. */
  detected_plate_id: z.string().nullable().optional(),
  /** The canonical plate type of `detected_plate_id` (`PLATE_TYPES`, or a future string); `null` when unread or
   * unknown. */
  detected_plate_type: z.string().nullable().optional(),
  /** The speed level the printer reports (`spd_lvl`); `null` while unknown. */
  speed_level: z.enum(SPEED_LEVELS).nullable().optional(),
  /** When the bridge switches each heater it set back off (its 30-minute hold); `null` while it holds none. Absent
   * on bridges before it (no auto-off time is shown then). */
  heat_off_at: z.object({ nozzle: isoTime.nullable(), bed: isoTime.nullable() }).optional(),
  /** The AMS loads, unloads or purges filament (`ams_status` high byte 1); absent on an older bridge. */
  filament_changing: z.boolean().optional(),
  /** The chamber light is on; `null` while unknown. */
  chamber_light: z.boolean().nullable().optional(),
  /** What the printer is doing within a print, finer than `state`; kept while paused. `null` while unknown. */
  stage: PrinterStageSchema.nullable().optional(),
  /** The fans the P2S reports, in percent; `null` while unknown. (`airduct_mode` is not read: its names are not
   * confirmed yet.) */
  fans: PrinterFansSchema.nullable().optional(),
  /** The printer's own camera checks (AP-48), read only; `null` when it reports none, absent on an older bridge. */
  camera_checks: PrinterCameraChecksSchema.nullable().optional(),
});
export type PrinterSnapshot = z.infer<typeof PrinterSnapshotSchema>;

// --- Machine queue & plate clearance (`GET /api/queue`, `/api/jobs/*`, `/api/plate*`; AP-22 / AP-26) ---
//
// The queue has no `schema_version`: the bridge may add statuses and reasons at any time. The lists in ./printer.ts
// are the values this app knows; every status- or reason-like field accepts any string (`OpenEnum`) and the client
// shows a value it does not know with a neutral fallback text instead of refusing the whole answer. Ids, numbers and
// times stay strict.

/** One of the known values, or a string a newer bridge sends (shown with a fallback text). */
export type OpenEnum<T extends string> = T | (string & {});

/** A string of a list the bridge may extend; the type keeps the known values for the compiler. */
const openEnum = <T extends string>() => z.string().min(1) as unknown as z.ZodType<OpenEnum<T>>;

export const PlateTypeSchema = z.enum(PLATE_TYPES);

export const BridgePlateStatusSchema = z.object({
  state: z.enum(PLATE_STATES),
  since: isoTime,
  /** Canonical plate type (`PLATE_TYPES`) or a future string; `null` until set. */
  type: z.string().nullable(),
  last_job_id: z.number().int().min(1).nullable(),
});
export type BridgePlateStatus = z.infer<typeof BridgePlateStatusSchema>;

export const BridgeJobFilamentSchema = z.object({
  id: z.number().int().min(1),
  type: z.string().min(1),
  color_hex: z.string().regex(FILAMENT_COLOR_HEX).nullable(),
  tray_info_idx: z.string().nullable(),
  used_grams: z.number().min(0).nullable(),
  used_meters: z.number().min(0).nullable(),
});
export type BridgeJobFilament = z.infer<typeof BridgeJobFilamentSchema>;

export const BridgeJobObjectSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  skipped: z.boolean(),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable(),
});
export type BridgeJobObject = z.infer<typeof BridgeJobObjectSchema>;

export const BridgePreflightMessageSchema = z.object({
  code: z.string(),
  scope: openEnum<BridgePreflightScope>(),
  message: z.string(),
});
export type BridgePreflightMessage = z.infer<typeof BridgePreflightMessageSchema>;

/** A slot a filament maps to: an AMS unit (from 0; an AMS HT from 128) and its slot (from 0), or the external spool. */
export const BridgeFilamentTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ams'), unit: z.number().int().min(0), slot: z.number().int().min(0) }),
  z.object({ kind: z.literal('external') }),
]);
export type BridgeFilamentTarget = z.infer<typeof BridgeFilamentTargetSchema>;

/** A spool of the inventory as a person finds it: its name and the code on its label. */
const BridgeSpoolNameSchema = z.object({
  spool_id: z.number().int().min(1),
  name: z.string(),
  code: z.string().nullable(),
});

/** The spool a person chose for a filament of a job. The bridge looks up its slot at every pre-flight. */
export const BridgeJobSpoolSchema = BridgeSpoolNameSchema.extend({ filament_id: z.number().int().min(1) });
export type BridgeJobSpool = z.infer<typeof BridgeJobSpoolSchema>;

/** A blocker; with `spool_not_loaded` the filament it is about and the loaded spools a person may take instead. */
export const BridgePreflightBlockerSchema = BridgePreflightMessageSchema.extend({
  filament_id: z.number().int().min(1).optional(),
  substitutes: z.array(BridgeSpoolNameSchema.extend({ target: BridgeFilamentTargetSchema })).optional(),
});
export type BridgePreflightBlocker = z.infer<typeof BridgePreflightBlockerSchema>;

export const BridgePrintMappingSchema = z.object({
  use_ams: z.boolean(),
  ams_mapping: z.array(z.number().int()),
  ams_mapping2: z.array(z.object({ ams_id: z.number().int(), slot_id: z.number().int() })),
});
export type BridgePrintMapping = z.infer<typeof BridgePrintMappingSchema>;

/**
 * One used filament of the file in a pre-flight result: what its mapped slot held when the check read it, for
 * "file colour → slot colour", and where it is printed from. Only the fields this app reads; what the slot held is
 * absent without a mapped slot and on older bridges.
 */
export const BridgeFilamentMappingSchema = z.object({
  /** `id` of the job's filament. */
  filament_id: z.number().int().min(1),
  /** Whether it has its slot (`mapped`), also while another filament blocks the job. */
  status: openEnum<'mapped' | 'unmapped' | 'ambiguous' | 'mismatch'>().optional(),
  /** How it found it: `spool`, the slot its chosen spool is in now; `manual`, a slot set by hand, which comes first. */
  match_kind: openEnum<'spool' | 'manual' | 'unmapped'>().optional(),
  target: BridgeFilamentTargetSchema.nullable().optional(),
  /** The material the mapped slot reported, as the printer names it. */
  target_material: z.string().nullable().optional(),
  /** The colour the mapped slot reported, `#RRGGBB` or `#RRGGBBAA` as given. */
  target_color_hex: z.string().nullable().optional(),
});
export type BridgeFilamentMapping = z.infer<typeof BridgeFilamentMappingSchema>;

/** Detailed pre-flight result carried on jobs by the parallel backend PR (optional for backwards compatibility). */
export const BridgePreflightResultSchema = z.object({
  phase: openEnum<BridgePreflightPhase>(),
  status: z.enum(['passed', 'blocked']),
  checked_at: isoTime,
  blockers: z.array(BridgePreflightBlockerSchema),
  warnings: z.array(BridgePreflightMessageSchema),
  /** Worth knowing and no reason to hesitate, such as a chosen spool in another slot (`spool_moved`): shown quietly.
   * Absent without any, and on older bridges. */
  notes: z.array(BridgePreflightMessageSchema).optional(),
  print_mapping: BridgePrintMappingSchema.nullable(),
  /** Each used filament and what its mapped slot held; absent on older bridges and older results. */
  filaments: z.array(BridgeFilamentMappingSchema).optional(),
});
export type BridgePreflightResult = z.infer<typeof BridgePreflightResultSchema>;

/**
 * The printer's own reason a `FAILED` job failed (bridge `JobPrintError`): the last non-zero `print_error` of its
 * print with the HMS entries active then. The texts come in the language of the request, English when the bridge's
 * catalogue has no German; `message` is `null` without a text (the code stands alone then).
 */
export const BridgeJobPrintErrorSchema = z.object({
  code: z.number().int().min(1),
  /** The same code as 8 hex digits (`0300400C`); shown as `0300-400C`. */
  hex: z.string().regex(/^[0-9A-F]{8}$/),
  message: z.string().nullable(),
  hms: z.array(z.object({ code: z.string().min(1), message: z.string().nullable() })),
});
export type BridgeJobPrintError = z.infer<typeof BridgeJobPrintErrorSchema>;

export const BridgeJobSchema = z.object({
  id: z.number().int().min(1),
  request_id: z.number().int().min(1).nullable(),
  filename: z.string(),
  plate: z.number().int().min(1),
  status: openEnum<BridgeJobStatus>(),
  queue_position: z.number().int().min(1).nullable(),
  on_hold: z.boolean(),
  preflight: openEnum<BridgePreflightState>(),
  cancel_requested: z.boolean(),
  failure_reason: openEnum<BridgeFailureReason>().nullable(),
  outcome: openEnum<BridgePrintOutcome>().nullable(),
  requeued_from: z.number().int().min(1).nullable(),
  has_thumbnail: z.boolean(),
  /** Another value for every picture of the job, `null` without one: the bridge replaces the one from the file with its
   * own. Opaque. Absent on older bridges: the picture never changes. */
  thumbnail_version: z.string().nullable().optional(),
  estimated_time_s: z.number().int().min(0).nullable(),
  weight_grams: z.number().min(0).nullable(),
  plate_type: z.string().nullable(),
  nozzle_diameter: z.number().positive().nullable(),
  printer_model_id: z.string().nullable(),
  printer_model: z.string().nullable(),
  md5: z.string().nullable(),
  filaments: z.array(BridgeJobFilamentSchema),
  objects: z.array(BridgeJobObjectSchema),
  created_at: isoTime,
  updated_at: isoTime,
  started_at: isoTime.nullable(),
  finished_at: isoTime.nullable(),
  /** Absent on older bridges, `null` when not yet checked, object once evaluated. */
  preflight_result: BridgePreflightResultSchema.nullable().optional(),
  /** Why the bridge put the job back on hold after a start that failed before the send; absent on older bridges. */
  hold_reason: openEnum<BridgeHoldReason>().nullable().optional(),
  /** The spools a person chose for its filaments; empty for an uploaded file, absent on older bridges. */
  filament_spools: z.array(BridgeJobSpoolSchema).optional(),
  /** The job's file is still stored on the bridge; `false`: an ended job lost it (the newest ended jobs keep theirs)
   * and cannot be queued again – the file must be uploaded again. Absent on older bridges (read as stored). */
  has_file: z.boolean().optional(),
  /** Stands for what a release would start (mapping, what the mapped slots hold, warnings). Opaque: the app sends it
   * back as shown with a release, never builds it. Absent on older bridges: a release then has no body. */
  preflight_fingerprint: z.string().optional(),
  /** Power off after the print (AP-44): when the job ends `COMPLETED`, the bridge switches the smart plug off once
   * the nozzle has cooled down. Set with the release or `PUT /api/jobs/{id}/power-off-after` until the job ends.
   * Absent on older bridges: the app offers no switch. */
  power_off_after: z.boolean().optional(),
  /** Why a `FAILED` job failed, as the printer named it; `null` for every other job and for a failure the printer
   * gave no code for. Absent on older bridges. */
  print_error: BridgeJobPrintErrorSchema.nullable().optional(),
});
export type BridgeJob = z.infer<typeof BridgeJobSchema>;

/**
 * `POST /api/jobs/{id}/release` with the job's `preflight_fingerprint` as the person was shown it, and the switch
 * "power off after the print" when the person was shown it (left out: unchanged). The bridge's body is strict:
 * `power_off_after` goes only to a bridge whose jobs carry it. `acknowledge_runout` (to-do `release-runout-prompt`):
 * `false` asks a bridge that knows it for the run-out prompt (409 with `runout`), `true` after the person confirmed
 * it; a bridge before it refuses the field (400), and the app releases again without it (`bridgeApi.releaseJob`).
 */
export const BridgeReleaseRequestSchema = z.object({
  preflight_fingerprint: z.string().min(1).max(400).optional(),
  power_off_after: z.boolean().optional(),
  acknowledge_runout: z.boolean().optional(),
});
export type BridgeReleaseRequest = z.infer<typeof BridgeReleaseRequestSchema>;

/** `PUT /api/jobs/{id}/power-off-after`: the switch of a job that has not ended, also while it prints. */
export const BridgeJobPowerOffAfterRequestSchema = z.object({ value: z.boolean() });
export type BridgeJobPowerOffAfterRequest = z.infer<typeof BridgeJobPowerOffAfterRequestSchema>;

/**
 * A spool a job is expected to empty, or to leave with the reserve or less (`tight`; bridge `RunoutForecast`,
 * to-do `release-runout-prompt`): what is known to be left on it, what the job takes from its slot, and what the
 * jobs before it take from the same slot. Never a blocker: the person may release anyway, as the spool is swapped
 * during the print.
 */
export const BridgeRunoutForecastSchema = z.object({
  target: BridgeFilamentTargetSchema,
  /** The copy of the app's spool, else a Bambu spool's own estimate (`estimated`). */
  remaining_grams: z.number().min(0),
  needed_grams: z.number().min(0),
  ahead_grams: z.number().min(0),
  estimated: z.boolean(),
  /**
   * The spool is expected to hold, with the bridge's reserve of 20 g or less to spare: tight, not short. Left out
   * when it is expected to run out, and by a bridge from before the reserve.
   */
  tight: z.literal(true).optional(),
});
export type BridgeRunoutForecast = z.infer<typeof BridgeRunoutForecastSchema>;

/**
 * The 409 of a release whose fresh pre-flight no longer stands for what was shown (another mapping, another spool in
 * a mapped slot, a new warning): the error and the job as it is now, with its new result and fingerprint. A 409
 * whose `details` are `preflight.<code>` is a blocked release (no `job`).
 */
export const BridgeReleaseConflictSchema = BridgeErrorResponseSchema.extend({
  job: BridgeJobSchema.optional(),
  /** A release refused for the run-out prompt (`acknowledge_runout: false`, details path
   * `queue.runout_unacknowledged`): each spool the job is expected to empty. */
  runout: z.array(BridgeRunoutForecastSchema).optional(),
});
export type BridgeReleaseConflict = z.infer<typeof BridgeReleaseConflictSchema>;

export const BridgeQueueDecisionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), job_id: z.number().int().min(1) }),
  z.object({ action: z.literal('wait'), reason: openEnum<BridgeWaitReason>() }),
]);
export type BridgeQueueDecision = z.infer<typeof BridgeQueueDecisionSchema>;

export const BridgeQueueOverviewSchema = z.object({
  plate: BridgePlateStatusSchema,
  decision: BridgeQueueDecisionSchema,
  /** The active job, every queued job, the newest ended jobs (50 by default) and the job on the plate. */
  jobs: z.array(BridgeJobSchema),
  /** How many ended jobs there are in all (`jobs` holds only the newest); absent on older bridges, which list all. */
  ended_total: z.number().int().min(0).optional(),
});
export type BridgeQueueOverview = z.infer<typeof BridgeQueueOverviewSchema>;

export const BridgeMoveJobRequestSchema = z.object({ to: z.enum(BRIDGE_JOB_MOVES) });
export type BridgeMoveJobRequest = z.infer<typeof BridgeMoveJobRequestSchema>;

export const BridgeConfirmPlateRequestSchema = z.object({
  outcome: z.enum(BRIDGE_PRINT_OUTCOMES).optional(),
});
export type BridgeConfirmPlateRequest = z.infer<typeof BridgeConfirmPlateRequestSchema>;

// --- Printer actions (`POST /api/printer/{ignore,pause,resume,stop,speed,light}`, `POST /api/plate/detect`) ---
//
// Each answers once a report of the printer shows the change (else 504 `timeout`). Plate types are open strings like
// `plate.type`; the state and the speed level of a control result too (the app does not read them – it waits for
// the snapshot – so a newer bridge's value must not turn a done action into an error). Speed is admin only, the
// others admin and panel.

/** `POST /api/printer/{ignore,pause,resume,stop}`: the state the printer reported after the command (`printing`,
 * `paused`, `failed` …). */
export const PrinterControlResultSchema = z.object({
  state: openEnum<PrinterState>(),
  confirmed_at: isoTime,
});
export type PrinterControlResult = z.infer<typeof PrinterControlResultSchema>;

/** `POST /api/printer/speed` with `{ level }`: the speed level the printer reported. */
export const SetSpeedRequestSchema = z.object({ level: z.enum(SPEED_LEVELS) });
export type SetSpeedRequest = z.infer<typeof SetSpeedRequestSchema>;
export const SpeedControlResultSchema = z.object({
  speed_level: openEnum<SpeedLevel>(),
  confirmed_at: isoTime,
});
export type SpeedControlResult = z.infer<typeof SpeedControlResultSchema>;

/** `POST /api/printer/light` with `{ on }`: the chamber light as the printer reported it. */
export const SetLightRequestSchema = z.object({ on: z.boolean() });
export type SetLightRequest = z.infer<typeof SetLightRequestSchema>;
export const LightControlResultSchema = z.object({
  chamber_light: z.boolean(),
  confirmed_at: isoTime,
});
export type LightControlResult = z.infer<typeof LightControlResultSchema>;

// --- The extended control (AP-42, admin token only) ---------------------------------------------------------------

/** `POST /api/printer/temperature`: a heater's target in whole °C, 0 switches it off. */
export const SetTemperatureRequestSchema = z.object({
  heater: z.enum(HEATERS),
  target: z.number().int().min(0),
});
export type SetTemperatureRequest = z.infer<typeof SetTemperatureRequestSchema>;
export const TemperatureControlResultSchema = z.object({
  heater: z.enum(HEATERS),
  target: z.number().int(),
  /** The target the printer reported; another one than asked for when the printer set its own. */
  reported_target: z.number().int(),
  confirmed_at: isoTime,
  /** When the bridge switches the heater back off; `null` for 0. */
  off_at: isoTime.nullable(),
});
export type TemperatureControlResult = z.infer<typeof TemperatureControlResultSchema>;

/** `POST /api/printer/fan`: the part cooling fan in steps of 10 %. */
export const SetFanRequestSchema = z.object({
  fan: z.literal('part'),
  percent: z.number().int().min(0).max(100),
});
export type SetFanRequest = z.infer<typeof SetFanRequestSchema>;
export const FanControlResultSchema = z.object({
  fan: z.literal('part'),
  percent: z.number().int(),
  reported_percent: z.number().int(),
  confirmed_at: isoTime,
});
export type FanControlResult = z.infer<typeof FanControlResultSchema>;

/** `POST /api/printer/airduct` (not offered yet: the mode names are unconfirmed on the P2S). */
export const SetAirductRequestSchema = z.object({ mode: z.enum(AIRDUCT_MODES) });
export type SetAirductRequest = z.infer<typeof SetAirductRequestSchema>;
export const AirductControlResultSchema = z.object({
  mode: openEnum<AirductMode>(),
  mode_id: z.number().int(),
  confirmed_at: isoTime,
});
export type AirductControlResult = z.infer<typeof AirductControlResultSchema>;

/** `POST /api/printer/load` with an AMS slot; `POST /api/printer/unload` without a body. */
export const LoadFilamentRequestSchema = z.object({ ams_id: z.number().int(), tray_id: z.number().int() });
export type LoadFilamentRequest = z.infer<typeof LoadFilamentRequestSchema>;
/** 202: the change has begun, not finished (1–3 minutes); the slot's `in_use` shows the end. */
export const FilamentChangeResultSchema = z.object({
  status: z.literal('started'),
  action: z.enum(['load', 'unload']),
  ams_id: z.number().int(),
  tray_id: z.number().int(),
  started_at: isoTime,
});
export type FilamentChangeResult = z.infer<typeof FilamentChangeResultSchema>;

/** `POST /api/plate/detect`: the camera scan of the plate. Never changes `plate.state`. */
export const DetectPlateResultSchema = z.object({
  /** The marker the camera read (`"00000"` unread). */
  detected_plate_id: z.string().nullable(),
  /** The recognised plate type; `null` when the marker was not recognised. */
  detected_plate_type: z.string().nullable(),
  /** The plate type the bridge keeps after the scan: the recognised one, else the one set before. */
  plate_type: z.string().nullable(),
  confirmed_at: isoTime,
});
export type DetectPlateResult = z.infer<typeof DetectPlateResultSchema>;

// --- The spools in the AMS slots (`GET /api/slots`, `PUT|DELETE /api/slots/{ams_id}/{tray_id}`; AP-33) ---
//
// Mirrors `src/shared/slots.ts` and the spool copy of `src/shared/spools.ts` of the bridge by hand. Tolerant like the
// queue: sources, statuses and reasons accept any string (a newer bridge's value gets a fallback text), colours any
// string (the client draws only what passes `FILAMENT_COLOR_HEX` after upper-casing), and `unverified` may be absent
// (an older bridge). Ids and numbers stay strict.

/** A spool of the bridge's copy of the app's filament spools; `id` is the id of the item in the app. */
export const BridgeSpoolSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  material: z.string().nullable(),
  color_name: z.string().nullable(),
  /** `#RRGGBB`; `null` without a valid one. */
  color_hex: z.string().nullable(),
  maker: z.string().nullable(),
  /** Filament left on the spool, in g. */
  quantity_g: z.number(),
  /** Filament on a full spool, in g; `null` when unknown. */
  nominal_weight_g: z.number().nullable(),
  /** The spool ID of an original Bambu spool, if the spool has one. */
  bambu_tray_uuid: z.string().nullable(),
  /** The filament ID to use (the spool's own, otherwise the default of its material). */
  filament_id: z.string().nullable().optional(),
});
export type BridgeSpool = z.infer<typeof BridgeSpoolSchema>;

/** `GET /api/spools?q=&limit=`: the copy's spools by name (at most `BRIDGE_SPOOL_LIMIT`). */
export const BridgeSpoolListSchema = z.object({
  spools: z.array(BridgeSpoolSchema),
  synced_at: isoTime.nullable(),
});
export type BridgeSpoolList = z.infer<typeof BridgeSpoolListSchema>;

/** `POST /api/spools/{id}/link`: gives a spool of the app a Bambu spool ID (the app never links tags here). */
export const BridgeSpoolLinkRequestSchema = z.object({
  bambu_tray_uuid: z.string().regex(/^(?!0{32}$)[0-9A-F]{32}$/),
});
export type BridgeSpoolLinkRequest = z.infer<typeof BridgeSpoolLinkRequestSchema>;

/** What the printer reports for a position. */
export const BridgeSlotReportedSchema = z.object({
  tray_type: z.string().nullable(),
  tray_info_idx: z.string().nullable(),
  /** `#RRGGBBAA` (or `#RRGGBB`) as reported. */
  color_hex: z.string().nullable(),
  nozzle_temp_min: z.number().int().nullable(),
  nozzle_temp_max: z.number().int().nullable(),
  /** The K profile of the slot; -1 the printer default. */
  cali_idx: z.number().int().nullable(),
  /** An original Bambu spool (RFID). */
  bambu: z.boolean().nullable(),
  /** The spool ID of an original Bambu spool; `null` for any other. */
  tray_uuid: z.string().nullable(),
});
export type BridgeSlotReported = z.infer<typeof BridgeSlotReportedSchema>;

export const BridgeSlotAssignmentSchema = z.object({
  spool_id: z.number().int().positive(),
  source: openEnum<BridgeSlotSource>(),
  assigned_at: isoTime,
  /** The K profile the bridge selected last; `null`: none (Bambu spool, or it failed). */
  cali_idx: z.number().int().nullable(),
});
export type BridgeSlotAssignment = z.infer<typeof BridgeSlotAssignmentSchema>;

/** One AMS slot or the external holder (`ams_id` 255, `tray_id` 254). */
export const BridgeSlotSchema = z.object({
  ams_id: z.number().int(),
  tray_id: z.number().int(),
  external: z.boolean(),
  /** `null` when not known (the external holder). */
  present: z.boolean().nullable(),
  /** The raw tray state of the AMS: 10 empty, 11 ready, others while it reads; `null` for the external holder. */
  state: z.number().int().nullable(),
  /** The printer feeds from here right now. */
  in_use: z.boolean(),
  /** `null` when the printer reports nothing for the position now. */
  reported: BridgeSlotReportedSchema.nullable(),
  assignment: BridgeSlotAssignmentSchema.nullable(),
  /** The assigned spool from the copy; `null` without an assignment or when the copy lacks it. */
  spool: BridgeSpoolSchema.nullable(),
  /** The AMS has not read the spool since it was pushed in: the values may be the previous spool's. Absent on
   * older bridges. */
  unverified: z.boolean().optional(),
  /** An original Bambu spool whose spool ID no spool of the copy has: offer to link one. */
  unknown_bambu_spool: z.boolean(),
});
export type BridgeSlot = z.infer<typeof BridgeSlotSchema>;

/**
 * The slot list of `GET /api/slots` and of the live `slots` message. `fresh` `false`: the reported values are the
 * last ones known, not the printer's now (assigning answers 503 until they are), as of `stale_since` (`null` when
 * there was no such report since the bridge started), for `stale_reason` (`no_report`, `printer_unreachable`,
 * `printer_silent`, `awaiting_slots`; the bridge may add reasons). All three absent on older bridges: as before.
 * `spools_stale` `true`: the spools come from the bridge's copy because it cannot reach the app (its last refresh
 * failed, none succeeded yet, or the access is off), as of `spools_synced_at` (`null`: never); both absent on older
 * bridges.
 */
export const BridgeSlotListSchema = z.object({
  slots: z.array(BridgeSlotSchema),
  fresh: z.boolean().optional(),
  stale_since: isoTime.nullable().optional(),
  stale_reason: openEnum<BridgeSlotStaleReason>().nullable().optional(),
  spools_stale: z.boolean().optional(),
  spools_synced_at: isoTime.nullable().optional(),
});
export type BridgeSlotList = z.infer<typeof BridgeSlotListSchema>;
/** Whether the slot list is the printer's now and its spools the app's (the fields of `BridgeSlotList` besides
 * `slots`). */
export type BridgeSlotFreshness = Pick<
  BridgeSlotList,
  'fresh' | 'stale_since' | 'stale_reason' | 'spools_stale' | 'spools_synced_at'
>;

export const BridgeKProfileResultSchema = z.object({
  status: openEnum<BridgeKProfileStatus>(),
  /** The K profile of the slot now; -1 the printer default; `null` when it failed. */
  cali_idx: z.number().int().nullable(),
  name: z.string().nullable(),
  reason: openEnum<BridgeKProfileReason>().nullable(),
});
export type BridgeKProfileResult = z.infer<typeof BridgeKProfileResultSchema>;

/** `PUT /api/slots/{ams_id}/{tray_id}` with `{ spool_id }`. `k_profile` is `null` for an original Bambu spool. */
export const BridgeSlotAssignResultSchema = z.object({
  slot: BridgeSlotSchema,
  k_profile: BridgeKProfileResultSchema.nullable(),
});
export type BridgeSlotAssignResult = z.infer<typeof BridgeSlotAssignResultSchema>;

/**
 * How the release of the external holder reset its filament setting at the printer (`printer_reset.status`):
 * `cleared` (the printer shows it empty), `already_empty` (nothing sent), `not_confirmed` (sent, but the printer still
 * shows its filament), `not_sent` (the printer could not be reached). The assignment is gone in every case.
 */
export const BRIDGE_EXTERNAL_RESET_STATUSES = [
  'cleared',
  'already_empty',
  'not_confirmed',
  'not_sent',
] as const;
export type BridgeExternalResetStatus = (typeof BRIDGE_EXTERNAL_RESET_STATUSES)[number];

/**
 * `DELETE /api/slots/{ams_id}/{tray_id}`: the slot afterwards. `printer_reset` only for the external holder (`null`
 * for an AMS slot); absent on older bridges, which never reset it.
 */
export const BridgeSlotReleaseResultSchema = BridgeSlotSchema.extend({
  printer_reset: z
    .object({ status: openEnum<BridgeExternalResetStatus>(), at: isoTime.nullable() })
    .nullable()
    .optional(),
});
export type BridgeSlotReleaseResult = z.infer<typeof BridgeSlotReleaseResultSchema>;

// --- The run-out of the print that runs (`GET /api/runout`, `PUT /api/runout/answer`, the live `runout` message;
// to-do `print-multi-spool-runout`) ---

const RunoutSlotSchema = z.object({ ams_id: z.number().int(), tray_id: z.number().int() });
const RunoutSpoolSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().nullable(),
  /** Its inventory code (`F004`): two spools may have the same name. */
  code: z.string().nullable(),
  material: z.string().nullable(),
  color_name: z.string().nullable(),
  color_hex: z.string().nullable(),
  quantity_g: z.number().nullable(),
});
export type BridgeRunoutSpool = z.infer<typeof RunoutSpoolSchema>;

export const BridgeRunoutSchema = z.object({
  /** Names the run-out for the answer; another one has another id. */
  id: z.string().min(1),
  job_id: z.number().int().positive(),
  request_id: z.number().int().positive().nullable(),
  /** The slot that ran out, when, and how far the print was. */
  slot: RunoutSlotSchema,
  ran_out_at: isoTime,
  percent: z.number(),
  layer: z.number().int().nullable(),
  /** The printer is paused for it. */
  waiting: z.boolean(),
  /** Whether a spool sits in that slot now; `null` unknown. */
  slot_present: z.boolean().nullable(),
  /** The bridge refuses a resume (409): the slot is reported empty and nothing stands in for it. */
  resume_blocked: z.boolean(),
  /** What the slot was set to: it takes this filament ID only. */
  filament: z
    .object({
      filament_id: z.string().nullable(),
      material: z.string().nullable(),
      color_hex: z.string().nullable(),
    })
    .nullable(),
  /** The spool that ran out and what the inventory will still say after the print; `null` unknown. */
  spool: RunoutSpoolSchema.nullable(),
  left_g: z.number().nullable(),
  /** "Was the spool empty?" is asked, and the answer so far. */
  question: z.boolean(),
  empty: z.boolean().nullable(),
  /** What the print goes on with: a new spool in the slot, or another slot (`by_itself`: the printer switched). */
  next: z
    .object({
      slot: RunoutSlotSchema,
      by_itself: z.boolean(),
      spool: RunoutSpoolSchema.nullable(),
      same_color: z.boolean().nullable(),
    })
    .nullable(),
  /** A spool was pushed in that nobody named. */
  choose_spool: z.boolean(),
  /** The other slots with the same filament ID, the same colour first. */
  others: z.array(
    z.object({
      slot: RunoutSlotSchema,
      material: z.string().nullable(),
      color_hex: z.string().nullable(),
      spool: RunoutSpoolSchema.nullable(),
      same_color: z.boolean(),
    }),
  ),
});
export type BridgeRunout = z.infer<typeof BridgeRunoutSchema>;

/** `null`: the print that runs has no run-out. */
export const BridgeRunoutStateSchema = z.object({ runout: BridgeRunoutSchema.nullable() });
export type BridgeRunoutState = z.infer<typeof BridgeRunoutStateSchema>;

// --- The printer's smart plug (`GET /api/plug`, `POST /api/plug/switch`, the live `plug` message; AP-44) ---
//
// A Voltcraft SEM6000 that an MQTT bridge on the server owns (Home Assistant uses the plug too, and it takes one
// Bluetooth connection at a time): the bruno bridge reads its state and energy over MQTT and switches it. Admin
// token only. The bridge's contract is its src/shared/plug.ts.

/** What a switch would do now. */
export const BridgePlugSwitchInfoSchema = z.object({
  /** `POST /api/plug/switch` with `on` would be taken: set up, the broker connected, the plug reachable. */
  can_on: z.boolean(),
  /** With `off`: as `can_on` (warnings do not stop it; `emergency: true` while `off_hold` is `emergency`). */
  can_off: z.boolean(),
  /** Why the plug cannot be switched at all now; `null` when it can. */
  unavailable: openEnum<BridgePlugUnavailableReason>().nullable().optional(),
  /** `normal`: the off is a hold of 2 s; `emergency`: the printer prints, a hold of 10 s and `emergency: true`.
   * Absent on an older bridge (normal). */
  off_hold: openEnum<BridgePlugOffHold>().optional(),
  /** What to know before the off, most important first (hints, not a refusal). Absent on an older bridge. */
  off_warnings: z.array(openEnum<BridgePlugOffWarning>()).optional(),
  /** An older bridge: why it would refuse an off (shown as a warning). */
  off_refused: openEnum<BridgePlugOffWarning>().nullable().optional(),
  /** A switch published whose state the plug has not reported yet; `null` when none. */
  pending: z.enum(BRIDGE_PLUG_STATES).nullable().optional(),
});
export type BridgePlugSwitchInfo = z.infer<typeof BridgePlugSwitchInfoSchema>;

/** The automatic off of a cold, idle printer without work. */
export const BridgePlugAutoOffSchema = z.object({
  enabled: z.boolean(),
  minutes: z.number().int().positive().nullable(),
  /** When the plug goes off if nothing changes; `null` while a condition does not hold or when not set up. */
  due_at: isoTime.nullable(),
});
export type BridgePlugAutoOff = z.infer<typeof BridgePlugAutoOffSchema>;

const plugValue = z.number().min(0).nullable();

/** The plug as the bridge sees it (`GET /api/plug`; the live `plug` message carries the same in `plug`). */
export const BridgePlugStatusSchema = z.object({
  /** The bridge has a plug (or the simulated one of `MOCK_HARDWARE`). `false`: the app shows nothing of it. */
  configured: z.boolean(),
  simulated: z.boolean().optional(),
  broker_connected: z.boolean(),
  /** What the MQTT bridge that owns the plug says of itself; `null` until it said something. */
  bridge_online: z.boolean().nullable(),
  /** Whether that MQTT bridge reaches the plug; `null` until it said something. */
  available: z.boolean().nullable(),
  /** As the plug last reported; `null` until it reported. */
  state: z.enum(BRIDGE_PLUG_STATES).nullable(),
  power_w: plugValue,
  voltage_v: plugValue,
  current_a: plugValue,
  freq_hz: plugValue,
  /** When the bridge got the state and the four values. */
  state_at: isoTime.nullable(),
  /** The state and its values are older than 60 s or were never reported: shown as they were, marked. */
  state_stale: z.boolean(),
  /** The plug's own counter of today, in kWh (from midnight). */
  today_kwh: plugValue,
  energy_at: isoTime.nullable(),
  energy_stale: z.boolean(),
  switch: BridgePlugSwitchInfoSchema,
  auto_off: BridgePlugAutoOffSchema.optional(),
});
export type BridgePlugStatus = z.infer<typeof BridgePlugStatusSchema>;

/** `POST /api/plug/switch` with `{ state }`; `emergency: true` for an off while `off_hold` is `emergency`. */
export const BridgePlugSwitchRequestSchema = z.object({
  state: z.enum(BRIDGE_PLUG_STATES),
  emergency: z.boolean().optional(),
});
export type BridgePlugSwitchRequest = z.infer<typeof BridgePlugSwitchRequestSchema>;

/** The answer of a switch: 200 when the plug followed within 5 s, 202 (`followed: false`) when it was published. */
export const BridgePlugSwitchResultSchema = z.object({
  requested: z.enum(BRIDGE_PLUG_STATES),
  followed: z.boolean(),
  plug: BridgePlugStatusSchema,
});
export type BridgePlugSwitchResult = z.infer<typeof BridgePlugSwitchResultSchema>;
