// The fixed values of the bridge's printer snapshot (`GET /api/printer`), without zod: the client imports them at
// run time (its guard in client/api/bridge.ts), the zod schema in ./bridge.ts builds on them.

/** The version of the snapshot this app reads; the bridge raises it with every change a reader could misread. */
export const PRINTER_SNAPSHOT_VERSION = 1;

export const PRINTER_STATES = [
  'idle',
  'preparing',
  'printing',
  'paused',
  'finished',
  'failed',
  'unknown',
] as const;
export type PrinterState = (typeof PRINTER_STATES)[number];

/** `printer`: the real one; `simulation`: made up (`MOCK_HARDWARE=true`); `replay`: recordings played back. */
export const PRINTER_SOURCES = ['printer', 'simulation', 'replay'] as const;
export type PrinterSource = (typeof PRINTER_SOURCES)[number];

/** The printer's speed levels (Bambu `spd_lvl` 1–4: 50, 100, 124 and 166 %), slowest first. */
export const SPEED_LEVELS = ['silent', 'standard', 'sport', 'ludicrous'] as const;
export type SpeedLevel = (typeof SPEED_LEVELS)[number];

// The extended control (AP-42; bridge `src/shared/control.ts`): the printer's own limits and steps.
/** Highest nozzle target the bridge takes (P2S hot end up to 300 °C). */
export const NOZZLE_MAX_C = 300;
/** Highest bed target the bridge takes (P2S heatbed up to 110 °C). */
export const BED_MAX_C = 110;
/** The part cooling fan in the steps of the printer's own screen. */
export const FAN_STEP_PERCENT = 10;
/** How long the bridge holds a target it set before it switches the heater off again. */
export const HEAT_HOLD_MINUTES = 30;
export const HEATERS = ['nozzle', 'bed'] as const;
export type Heater = (typeof HEATERS)[number];
/** The air duct's modes by ha-bambulab's names; unconfirmed on the P2S, so the app does not offer them yet. */
export const AIRDUCT_MODES = ['cooling', 'heating'] as const;
export type AirductMode = (typeof AIRDUCT_MODES)[number];

/**
 * What the printer is doing within a print (`stage.name`, the bridge's `PRINTER_STAGES`): `none` between prints,
 * `unknown` for a stage number the bridge has not named (shown with its `code`). A newer bridge may add names.
 */
export const PRINTER_STAGES = [
  'none',
  'printing',
  'auto_bed_leveling',
  'heatbed_preheating',
  'sweeping_xy_mech_mode',
  'changing_filament',
  'heating_hotend',
  'calibrating_extrusion',
  'identifying_build_plate_type',
  'homing_toolhead',
  'cleaning_nozzle_tip',
  'print_calibration_lines',
  'waiting_for_heatbed_temperature',
  'purifying_chamber_air',
  'unknown',
] as const;
export type PrinterStageName = (typeof PRINTER_STAGES)[number];

/**
 * The coarse phase of a print (`stage.phase`, the bridge's `PRINTER_PHASES`): `preparing` everything before the first
 * layer, `printing` the layers, `changing_filament`, `paused`, `finishing` after the last layer while the state still
 * says it prints (the air purification: the printer still reports 64 % then), `idle` and `unknown` say no more than
 * the state. A newer bridge may add phases.
 */
export const PRINTER_PHASES = [
  'idle',
  'preparing',
  'printing',
  'changing_filament',
  'paused',
  'finishing',
  'unknown',
] as const;
export type PrinterPhase = (typeof PRINTER_PHASES)[number];

/** Whether the printer runs the firmware the bridge was tested with (`firmware.check.status`). */
export const FIRMWARE_STATUSES = ['tested', 'older', 'newer', 'unknown'] as const;
export type FirmwareStatus = (typeof FIRMWARE_STATUSES)[number];

/** `clear` only after a person confirmed it; `occupied` from the start of a print; `unknown` after a restart. */
export const PLATE_STATES = ['clear', 'occupied', 'unknown'] as const;
export type PlateState = (typeof PLATE_STATES)[number];

/** Canonical build plate types from the bridge (`bruno-bridge`, `src/shared/plate.ts`). */
export const PLATE_TYPES = [
  'cool_plate',
  'eng_plate',
  'hot_plate',
  'textured_plate',
  'textured_cool_plate',
  'supertack_plate',
] as const;
export type PlateType = (typeof PLATE_TYPES)[number];

/**
 * The plate types by their English original names, in every language (owner, 2026-12-19: the names printed on the
 * plates and used by the printer and the slicer; the touch panel shows the same).
 */
export const PLATE_TYPE_NAMES: Record<PlateType, string> = {
  cool_plate: 'Cool Plate',
  eng_plate: 'Engineering Plate',
  hot_plate: 'High Temp / Smooth PEI',
  textured_plate: 'Textured PEI Plate',
  textured_cool_plate: 'Textured Cool Plate',
  supertack_plate: 'Cool Plate SuperTack',
};

export const BRIDGE_JOB_STATUSES = [
  'QUEUED',
  'UPLOADING',
  'STARTING',
  'PRINTING',
  'PAUSED',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
] as const;
export type BridgeJobStatus = (typeof BRIDGE_JOB_STATUSES)[number];

export const BRIDGE_PREFLIGHT_STATES = ['pending', 'passed', 'blocked'] as const;
export type BridgePreflightState = (typeof BRIDGE_PREFLIGHT_STATES)[number];

export const BRIDGE_WAIT_REASONS = [
  'job_active',
  'printer_offline',
  'printer_busy',
  'plate_unknown',
  'plate_occupied',
  'queue_empty',
  'nothing_released',
] as const;
export type BridgeWaitReason = (typeof BRIDGE_WAIT_REASONS)[number];

export const BRIDGE_JOB_MOVES = ['top', 'up', 'down', 'bottom'] as const;
export type BridgeJobMove = (typeof BRIDGE_JOB_MOVES)[number];

export const BRIDGE_PRINT_OUTCOMES = ['good', 'bad'] as const;
export type BridgePrintOutcome = (typeof BRIDGE_PRINT_OUTCOMES)[number];

export const BRIDGE_FAILURE_REASONS = [
  'upload_failed',
  'start_timeout',
  'print_failed',
  'printer_lost_print',
  'bridge_restarted',
] as const;
export type BridgeFailureReason = (typeof BRIDGE_FAILURE_REASONS)[number];

/** Why the bridge put a queued job back on hold after its start failed before the start command was sent. */
export const BRIDGE_HOLD_REASONS = [
  'upload_failed',
  'preflight_blocked',
  'mapping_changed',
  'start_refused',
] as const;
export type BridgeHoldReason = (typeof BRIDGE_HOLD_REASONS)[number];

export const BRIDGE_PREFLIGHT_PHASES = ['release', 'start'] as const;
export type BridgePreflightPhase = (typeof BRIDGE_PREFLIGHT_PHASES)[number];

export const BRIDGE_PREFLIGHT_SCOPES = ['job', 'moment'] as const;
export type BridgePreflightScope = (typeof BRIDGE_PREFLIGHT_SCOPES)[number];

/** `#RRGGBB`, or `#RRGGBBAA` with an alpha value, upper case. */
export const FILAMENT_COLOR_HEX = /^#[0-9A-F]{6}([0-9A-F]{2})?$/;

// Bambu `print_error` codes of the build-plate warnings (confirmed on the P2S; bruno-bridge, `src/shared/printer.ts`,
// `PRINT_ERROR_CODES`): the printer pauses with one of them, and `POST /api/printer/ignore` lets it go on.

/** `0500-8051`: the plate on the bed does not match the plate the file was sliced for. */
export const PRINT_ERROR_PLATE_MISMATCH = 83_918_929;
/** `0500-8062`: the camera did not detect the plate's marker (e.g. Cool Plate SuperTack). */
export const PRINT_ERROR_PLATE_MARKER_MISSING = 83_918_946;

/** A numeric Bambu `print_error` code as the printer shows it, `XXXX-XXXX` (`83918929` → `"0500-8051"`). */
export function formatPrintErrorCode(code: number): string {
  const hex = (code >>> 0).toString(16).toUpperCase().padStart(8, '0');
  return `${hex.slice(0, 4)}-${hex.slice(4)}`;
}

/** `detected_plate_id` when the camera could not read the plate's marker. */
export const DETECTED_PLATE_ID_UNREAD = '00000';

// --- The spools in the AMS slots (`GET /api/slots`, AP-33; bridge `src/shared/slots.ts`) ---

/** The external holder as the slot API addresses it (an AMS slot: `ams_id` 0–3 / AMS HT 128–135 + `tray_id`). */
export const EXTERNAL_SLOT = { ams_id: 255, tray_id: 254 } as const;
/**
 * Whether a `print_error` says that the filament ran out: `xxxx-8011` and `xxxx-801A` of the filament modules, and
 * two codes of the printer itself (the rule of the bridge, `isRunoutError`).
 */
export function isRunoutCode(code: number | null | undefined): boolean {
  if (typeof code !== 'number' || code <= 0) return false;
  if (code === 0x0300_8004 || code === 0x0300_8015) return true;
  const low = code & 0xffff;
  return [0x07, 0x12, 0x18, 0x2a].includes((code >>> 24) & 0xff) && (low === 0x8011 || low === 0x801a);
}

/**
 * `print_error` of the printer's camera check for spaghetti: `0300-8003` (seen on the P2S, 2026-12-23, with the
 * pause), `0C00-8042` and `0C00-C004` (by the HMS lists).
 */
const SPAGHETTI_CODES: ReadonlySet<number> = new Set([0x0300_8003, 0x0c00_8042, 0x0c00_c004]);

/** Whether a `print_error` says that the printer's camera saw spaghetti. */
export const isSpaghettiCode = (code: number | null | undefined): boolean =>
  typeof code === 'number' && SPAGHETTI_CODES.has(code);

/** From this id on a unit is an AMS HT, which has one slot. */
export const AMS_HT_FIRST_ID = 128;

/** The short name of a slot as the printer shows it: `A2`, `B1`, `HT1`; `null` for the external spool. */
export function slotCode(slot: { ams_id: number; tray_id: number }): string | null {
  if (slot.ams_id === EXTERNAL_SLOT.ams_id) return null;
  if (slot.ams_id >= AMS_HT_FIRST_ID) return `HT${slot.ams_id - AMS_HT_FIRST_ID + 1}`;
  return `${String.fromCharCode(65 + (slot.ams_id % 26))}${slot.tray_id + 1}`;
}

/** The raw tray state of a read AMS slot (10 is empty; every other value: still reading). */
export const TRAY_STATE_READY = 11;

/** How an assignment came about: through the API, or an original Bambu spool known by its spool ID. */
export const BRIDGE_SLOT_SOURCES = ['manual', 'bambu'] as const;
export type BridgeSlotSource = (typeof BRIDGE_SLOT_SOURCES)[number];

/** Why the slot list is not the printer's now (`stale_reason` of `GET /api/slots`). */
export const BRIDGE_SLOT_STALE_REASONS = [
  'no_report',
  'printer_unreachable',
  'printer_silent',
  'awaiting_slots',
] as const;
export type BridgeSlotStaleReason = (typeof BRIDGE_SLOT_STALE_REASONS)[number];

// --- The printer's smart plug (`GET /api/plug`, `POST /api/plug/switch`; AP-44) ---

/** Whether the plug is on. */
export const BRIDGE_PLUG_STATES = ['on', 'off'] as const;
export type BridgePlugState = (typeof BRIDGE_PLUG_STATES)[number];

/**
 * What the bridge warns of before the plug goes off (`switch.off_warnings`, most important first, in this order): the
 * printer prints, a queue job is active, it is hot, the plug drew a printer's power in the last 3 min, or – out of
 * sight – its power is not known. Hints only: the owner switches off anyway (2026-12-19); only while the printer may
 * be printing the off is an emergency stop behind a longer hold (`off_hold`). An older bridge refused with these
 * codes (`off_refused`). The bridge may add codes. As the bridge's `PLUG_OFF_WARNINGS`.
 */
export const BRIDGE_PLUG_OFF_WARNINGS = [
  'off_printing',
  'off_job_active',
  'off_hot',
  'off_power_high',
  'off_unverified',
] as const;
export type BridgePlugOffWarning = (typeof BRIDGE_PLUG_OFF_WARNINGS)[number];

/** How the off is held: `normal` 2 s, `emergency` 10 s while the printer prints (sent with `emergency: true`). */
export const BRIDGE_PLUG_OFF_HOLDS = ['normal', 'emergency'] as const;
export type BridgePlugOffHold = (typeof BRIDGE_PLUG_OFF_HOLDS)[number];

/** The plug's code of a 409 for an off without `emergency: true` while the bridge asks for the emergency hold. */
export const BRIDGE_PLUG_OFF_NEEDS_EMERGENCY = 'off_needs_emergency';

/** Why the plug cannot be switched at all (`switch.unavailable`; `plug.<code>` in the 503's `details`). */
export const BRIDGE_PLUG_UNAVAILABLE_REASONS = [
  'not_configured',
  'broker_unreachable',
  'unavailable',
] as const;
export type BridgePlugUnavailableReason = (typeof BRIDGE_PLUG_UNAVAILABLE_REASONS)[number];

/** The K profile step of an assignment: selected, selected already, the printer default, or failed. */
export const BRIDGE_K_PROFILE_STATUSES = ['set', 'unchanged', 'default', 'failed'] as const;
export type BridgeKProfileStatus = (typeof BRIDGE_K_PROFILE_STATUSES)[number];

/** How the K profile was chosen: exactly one, none or several profiles with the filament ID and the nozzle. */
export const BRIDGE_K_PROFILE_REASONS = ['matched', 'none', 'ambiguous'] as const;
export type BridgeKProfileReason = (typeof BRIDGE_K_PROFILE_REASONS)[number];

/** The most spools `GET /api/spools` answers with at once. */
export const BRIDGE_SPOOL_LIMIT = 200;

/**
 * The largest file `POST /api/jobs` takes (bridge `DEFAULT_MAX_UPLOAD_BYTES`, `src/services/queue/files.ts`, 256 MiB).
 * The app checks it before sending: for a larger body the bridge answers 413 before reading it and the connection
 * closes, which a browser that is still sending reports as a network error, not as the 413.
 */
export const BRIDGE_UPLOAD_MAX_BYTES = 256 * 1024 * 1024;
