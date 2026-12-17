// What the app uses of the bridge's API (`bonzai-backend`, its contract is `GET /api/openapi.json` there): only the
// shapes the client reads today, kept minimal on purpose. The bridge answers in snake_case JSON and every error as
// `{ "error": { "code", "message", "details"? } }`, the message in the language of `Accept-Language`.
//
// The admin's browser calls the bridge directly (umbrella repo, docs/DECISIONS.md E3); the Worker never does. The
// client imports the types only (zod stays out of the bundle) and checks the answers with small guards
// (client/api/bridge.ts); the tests check those guards against these schemas.
//
// The printer snapshot mirrors `PrinterSnapshot` of the bridge (bonzai-backend, src/shared/printer.ts): the app's own
// copy, kept in step by hand (its fixed values are in ./printer.ts, which the client may import at run time). The
// bridge raises `schema_version` with every change an existing reader could misread.

import { z } from 'zod';
import {
  FILAMENT_COLOR_HEX,
  PLATE_STATES,
  PRINTER_SNAPSHOT_VERSION,
  PRINTER_SOURCES,
  PRINTER_STATES,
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
});
export type BridgeHealth = z.infer<typeof BridgeHealthSchema>;

/** `POST /api/printer/live/ticket`: a single-use ticket (30 s) that opens the WebSocket `GET /api/printer/live`. */
export const LiveTicketSchema = z.object({
  ticket: z.string().min(1),
  expires_at: z.string().min(1),
  expires_in_seconds: z.number().int().positive(),
});
export type LiveTicket = z.infer<typeof LiveTicketSchema>;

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
});
export type AmsTray = z.infer<typeof AmsTraySchema>;

export const ExternalSpoolSchema = z.object(filamentFields);
export type ExternalSpool = z.infer<typeof ExternalSpoolSchema>;

export const AmsUnitSchema = z.object({
  /** The first AMS is 0. */
  id: z.number().int().min(0),
  humidity_percent: z.number().min(0).max(100).nullable(),
  temperature: z.number().nullable(),
  firmware: z.string().nullable(),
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
  firmware: z.object({ printer: z.string().nullable() }),
  usb_stick: z.boolean().nullable(),
  door_open: z.boolean().nullable(),
});
export type PrinterSnapshot = z.infer<typeof PrinterSnapshotSchema>;
