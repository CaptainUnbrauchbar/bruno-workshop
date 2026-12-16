// What the app uses of the bridge's API (`bonzai-backend`, its contract is `GET /api/openapi.json` there): only the
// shapes the client reads today, kept minimal on purpose. The bridge answers in snake_case JSON and every error as
// `{ "error": { "code", "message", "details"? } }`, the message in the language of `Accept-Language`.
//
// The admin's browser calls the bridge directly (umbrella repo, docs/DECISIONS.md E3); the Worker never does. The
// client imports the types only (zod stays out of the bundle) and checks the answers with small guards
// (client/api/bridge.ts); the tests check those guards against these schemas.
//
// Not here yet: the printer snapshot (`GET /api/printer`), whose contract is being defined in the bridge.

import { z } from 'zod';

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
