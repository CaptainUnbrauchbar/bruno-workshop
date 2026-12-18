// Domain errors. Thrown in services and turned into `{ error: { code, message } }` in `app.onError`.
// Deliberately without a Hono import so that services stay usable outside HTTP (e.g. MCP).
// Instead of a finished text the error carries a function on the dictionary (`(m) => m.errors.jobNotFound(id)`);
// the text in the language of the request is only built by `toBody(m)`. `Error.message` (logs) is English.

import { API_MESSAGES, type ApiMessages, type Msg } from '../../shared/i18n/api';
import type { ErrorCode, ErrorResponse } from '../../shared/schemas';

export type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 411 | 413 | 415 | 429 | 500;

export type ErrorDetail = { path: string; message: Msg };

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: ErrorStatus;
  readonly text: Msg;
  readonly details?: ErrorDetail[];

  constructor(code: ErrorCode, status: ErrorStatus, text: Msg, details?: ErrorDetail[]) {
    super(text(API_MESSAGES.en));
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.text = text;
    this.details = details;
  }

  toBody(m: ApiMessages): ErrorResponse {
    const details = this.details?.map((d) => ({ path: d.path, message: d.message(m) }));
    return { error: { code: this.code, message: this.text(m), ...(details ? { details } : {}) } };
  }
}

export const notFound = (text: Msg) => new AppError('not_found', 404, text);
export const validationError = (text: Msg, details?: ErrorDetail[]) =>
  new AppError('validation_error', 400, text, details);
export const conflict = (text: Msg, details?: ErrorDetail[]) => new AppError('conflict', 409, text, details);
export const unauthorized = (text: Msg = (m) => m.errors.loginRequired) =>
  new AppError('unauthorized', 401, text);
export const forbidden = (text: Msg) => new AppError('forbidden', 403, text);
export const rateLimited = (text: Msg) => new AppError('rate_limited', 429, text);
export const lengthRequired = (text: Msg) => new AppError('validation_error', 411, text);
export const payloadTooLarge = (text: Msg) => new AppError('validation_error', 413, text);
export const unsupportedMediaType = (text: Msg) => new AppError('validation_error', 415, text);
