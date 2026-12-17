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

/** `clear` only after a person confirmed it; `occupied` from the start of a print; `unknown` after a restart. */
export const PLATE_STATES = ['clear', 'occupied', 'unknown'] as const;
export type PlateState = (typeof PLATE_STATES)[number];

/** Canonical build plate types from the bridge (`bonzai-backend`, `src/shared/plate.ts`). */
export const PLATE_TYPES = [
  'cool_plate',
  'eng_plate',
  'hot_plate',
  'textured_plate',
  'textured_cool_plate',
  'supertack_plate',
] as const;
export type PlateType = (typeof PLATE_TYPES)[number];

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
