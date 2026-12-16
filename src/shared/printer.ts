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

/** `#RRGGBB`, or `#RRGGBBAA` with an alpha value, upper case. */
export const FILAMENT_COLOR_HEX = /^#[0-9A-F]{6}([0-9A-F]{2})?$/;
