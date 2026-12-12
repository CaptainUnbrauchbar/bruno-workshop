-- Migration 0001: Nutzer, Sessions, Login-Sperre, Druckaufträge und Dateien.
-- Zeitstempel: ISO-8601 UTC als TEXT (2026-12-12T14:03:00Z). IDs werden nie wiederverwendet.

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  -- PBKDF2-SHA256: "pbkdf2-sha256$<iterationen>$<salt>$<hash>" (src/worker/lib/pin.ts)
  pin_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_login_at TEXT
);

-- Session-Cookie enthält ein Zufallstoken; gespeichert wird nur dessen SHA-256.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  renewed_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);

-- Fehlversuche je Schlüssel ("ip:<adresse>" bzw. "name:<name>") in einem 15-Minuten-Fenster.
CREATE TABLE login_attempts (
  key TEXT PRIMARY KEY,
  failures INTEGER NOT NULL DEFAULT 0,
  window_start TEXT NOT NULL
);

CREATE TABLE jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users (id),
  printer TEXT NOT NULL CHECK (printer IN ('3d', 'paper')),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'printing', 'done', 'picked_up', 'rejected')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  -- JSON-Array [{ "url": "...", "label": "..." | null }]
  links TEXT NOT NULL DEFAULT '[]',
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  -- nur 3D
  material TEXT,
  color TEXT,
  -- nur Papier
  paper_size TEXT,
  color_mode TEXT CHECK (color_mode IN ('bw', 'color')),
  duplex INTEGER CHECK (duplex IN (0, 1)),
  needed_by TEXT,
  admin_note TEXT,
  -- Reihenfolge innerhalb der Warteschlange eines Druckers (nur für status = 'queued' von Bedeutung)
  queue_pos REAL NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  status_changed_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);
CREATE INDEX jobs_user ON jobs (user_id);
CREATE INDEX jobs_queue ON jobs (printer, status, queue_pos);

CREATE TABLE job_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('model', 'image', 'document')),
  -- R2: jobs/{job_id}/{uuid}.{endung}
  r2_key TEXT NOT NULL UNIQUE,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX job_files_job ON job_files (job_id);
