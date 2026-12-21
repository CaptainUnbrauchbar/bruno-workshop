// Domain errors. Thrown in services and turned into `{ error: { code, message } }` in `app.onError`.
// Deliberately without a Hono import so that services stay usable outside HTTP (e.g. MCP).
// Instead of a finished text the error carries a function on the dictionary (`(m) => m.errors.jobNotFound(id)`);
// the text in the language of the request is only built by `toBody(m)`. `Error.message` (logs) is English.

import { API_MESSAGES, type ApiMessages, type Msg } from '../../shared/i18n/api';
import type { ErrorCode, ErrorResponse } from '../../shared/schemas';

export type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 411 | 413 | 415 | 429 | 500 | 502 | 503;

export type ErrorDetail = { path: string; message: Msg };

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: ErrorStatus;
  readonly text: Msg;
  readonly details?: ErrorDetail[];
  /** Only with `precondition_failed`: the stored values of the fields that did not match. */
  readonly current?: Record<string, string | null>;

  constructor(
    code: ErrorCode,
    status: ErrorStatus,
    text: Msg,
    details?: ErrorDetail[],
    current?: Record<string, string | null>,
  ) {
    super(text(API_MESSAGES.en));
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.text = text;
    this.details = details;
    this.current = current;
  }

  toBody(m: ApiMessages): ErrorResponse {
    const details = this.details?.map((d) => ({ path: d.path, message: d.message(m) }));
    return {
      error: {
        code: this.code,
        message: this.text(m),
        ...(details ? { details } : {}),
        ...(this.current ? { current: this.current } : {}),
      },
    };
  }
}

export const notFound = (text: Msg) => new AppError('not_found', 404, text);
export const validationError = (text: Msg, details?: ErrorDetail[]) =>
  new AppError('validation_error', 400, text, details);
export const conflict = (text: Msg, details?: ErrorDetail[]) => new AppError('conflict', 409, text, details);
/** 409 for a conditional write whose precondition no longer holds; `current` holds what is stored now. */
export const preconditionFailed = (
  text: Msg,
  current: Record<string, string | null>,
  details?: ErrorDetail[],
) => new AppError('precondition_failed', 409, text, details, current);
export const unauthorized = (text: Msg = (m) => m.errors.loginRequired) =>
  new AppError('unauthorized', 401, text);
export const forbidden = (text: Msg) => new AppError('forbidden', 403, text);
export const rateLimited = (text: Msg) => new AppError('rate_limited', 429, text);
/** A service the app depends on is not set up (503) or failed (502). */
export const unavailable = (text: Msg, status: 502 | 503 = 503) => new AppError('unavailable', status, text);
export const lengthRequired = (text: Msg) => new AppError('validation_error', 411, text);
export const payloadTooLarge = (text: Msg) => new AppError('validation_error', 413, text);
export const unsupportedMediaType = (text: Msg) => new AppError('validation_error', 415, text);
