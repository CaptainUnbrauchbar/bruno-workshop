-- Migration 0008: API tokens for scripts and AI agents, created and revoked in the app.
-- Only the SHA-256 of the token (base64url) is stored; the token itself is shown exactly once, on creation.
-- `prefix` (start of the token) only serves recognition. Not in the export and not in the backups.

CREATE TABLE api_tokens (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT NOT NULL CHECK (length(trim(name)) > 0),
  token_hash   TEXT NOT NULL UNIQUE,
  prefix       TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  last_used_at TEXT
);
