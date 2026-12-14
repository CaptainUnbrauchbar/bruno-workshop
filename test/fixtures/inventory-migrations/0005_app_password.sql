-- Migration 0005: password changed in the app (Mehr › Konto). At most one row; without a row the
-- secret APP_PASSWORD applies. `password_hash` is an HMAC with a key derived from SESSION_SECRET,
-- `version` is stored in every session (a new password logs other devices out), `env_fingerprint` binds the
-- row to the APP_PASSWORD that applied at the time of the change (see services/auth.ts).

CREATE TABLE app_password (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  version TEXT NOT NULL,
  env_fingerprint TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
