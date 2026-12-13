// Fachliche Fehler. Werden in Services geworfen und in `app.onError` zu `{ error: { code, message } }`.
// Bewusst ohne Hono-Import, damit Services auch außerhalb von HTTP (z. B. MCP) nutzbar bleiben.
// Statt eines fertigen Texts tragen sie eine Funktion, die das Wörterbuch der Anfragesprache bekommt:
// `throw notFound((m) => m.itemNotFound(id))`.

import { API_MESSAGES, type ApiMessages } from '../../shared/i18n/api';
import type { ErrorCode, ErrorResponse } from '../../shared/schemas';

export type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 415 | 429 | 500 | 503;

/** Meldung in der Sprache der Anfrage. */
export type Msg = (m: ApiMessages) => string;

export type ErrorDetail = { path: string; message: Msg };

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly status: ErrorStatus,
    readonly msg: Msg,
    readonly details?: ErrorDetail[],
  ) {
    // Für Logs und Tests ohne Anfrage: Englisch.
    super(msg(API_MESSAGES.en));
    this.name = 'AppError';
  }

  toBody(m: ApiMessages): ErrorResponse {
    const details = this.details?.map((d) => ({ path: d.path, message: d.message(m) }));
    return { error: { code: this.code, message: this.msg(m), ...(details ? { details } : {}) } };
  }
}

export const notFound = (msg: Msg) => new AppError('not_found', 404, msg);
export const validationError = (msg: Msg, details?: ErrorDetail[]) =>
  new AppError('validation_error', 400, msg, details);
export const conflict = (msg: Msg) => new AppError('conflict', 409, msg);
export const unauthorized = (msg: Msg = (m) => m.signInRequired) => new AppError('unauthorized', 401, msg);
export const forbidden = (msg: Msg) => new AppError('forbidden', 403, msg);
export const rateLimited = (msg: Msg) => new AppError('rate_limited', 429, msg);
export const notConfigured = (msg: Msg) => new AppError('not_configured', 503, msg);
export const payloadTooLarge = (msg: Msg) => new AppError('validation_error', 413, msg);
export const unsupportedMediaType = (msg: Msg) => new AppError('validation_error', 415, msg);
