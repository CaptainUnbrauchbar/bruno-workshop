-- Migration 0003: login lockout. Failed attempts per IP in a 15-minute window (see services/auth.ts).

CREATE TABLE login_attempts (
  ip TEXT PRIMARY KEY,
  failures INTEGER NOT NULL DEFAULT 0,
  window_start TEXT NOT NULL
);
