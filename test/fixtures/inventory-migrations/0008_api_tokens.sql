-- Migration 0008: API-Tokens für Skripte und KI-Agenten, in der App angelegt und widerrufen.
-- Gespeichert wird nur der SHA-256 des Tokens (base64url); das Token selbst sieht man genau einmal beim Anlegen.
-- `prefix` (Anfang des Tokens) dient nur zum Wiedererkennen. Nicht im Export und nicht in den Backups.

CREATE TABLE api_tokens (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT NOT NULL CHECK (length(trim(name)) > 0),
  token_hash   TEXT NOT NULL UNIQUE,
  prefix       TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  last_used_at TEXT
);
