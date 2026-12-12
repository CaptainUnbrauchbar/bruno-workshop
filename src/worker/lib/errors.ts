// Fachliche Fehler. Werden in Services geworfen und in `app.onError` zu `{ error: { code, message } }`.
// Bewusst ohne Hono-Import, damit Services auch außerhalb von HTTP (z. B. MCP) nutzbar bleiben.

import type { ErrorCode, ErrorResponse } from '../../shared/schemas';

export type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 411 | 413 | 415 | 429 | 500 | 502;

export type ErrorDetail = { path: string; message: string };

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: ErrorStatus;
  readonly details?: ErrorDetail[];

  constructor(code: ErrorCode, status: ErrorStatus, message: string, details?: ErrorDetail[]) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.details = details;
  }

  toBody(): ErrorResponse {
    return {
      error: { code: this.code, message: this.message, ...(this.details ? { details: this.details } : {}) },
    };
  }
}

export const notFound = (message: string) => new AppError('not_found', 404, message);
export const validationError = (message: string, details?: ErrorDetail[]) =>
  new AppError('validation_error', 400, message, details);
export const conflict = (message: string) => new AppError('conflict', 409, message);
export const unauthorized = (message = 'Bitte anmelden.') => new AppError('unauthorized', 401, message);
export const forbidden = (message: string) => new AppError('forbidden', 403, message);
export const rateLimited = (message: string) => new AppError('rate_limited', 429, message);
export const lengthRequired = (message: string) => new AppError('validation_error', 411, message);
export const payloadTooLarge = (message: string) => new AppError('validation_error', 413, message);
export const unsupportedMediaType = (message: string) => new AppError('validation_error', 415, message);
