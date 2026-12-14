-- Migration 0005: In der App geändertes Passwort (Mehr › Konto). Höchstens eine Zeile; ohne Zeile gilt das
-- Secret APP_PASSWORD. `password_hash` ist ein HMAC mit einem aus SESSION_SECRET abgeleiteten Schlüssel,
-- `version` steht in jeder Session (ein neues Passwort meldet andere Geräte ab), `env_fingerprint` bindet die
-- Zeile an das APP_PASSWORD, das beim Ändern galt (siehe services/auth.ts).

CREATE TABLE app_password (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  version TEXT NOT NULL,
  env_fingerprint TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
