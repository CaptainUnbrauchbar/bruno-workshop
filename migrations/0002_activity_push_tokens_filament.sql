-- Migration 0002: Nachrichtenverlauf und Lesestand, Web Push, API-Tokens, Filament aus dem Inventar,
-- Maße der 3D-Modelle und Aufbewahrungsfrist der Dateien.

-- Verlauf eines Auftrags: Nachrichten und Statuswechsel. user_id NULL = Person gelöscht bzw. System.
CREATE TABLE job_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users (id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('comment', 'status')),
  status TEXT CHECK (status IN ('queued', 'printing', 'done', 'picked_up', 'rejected')),
  body TEXT,
  created_at TEXT NOT NULL,
  CHECK (kind <> 'status' OR status IS NOT NULL),
  CHECK (kind <> 'comment' OR body IS NOT NULL)
);
CREATE INDEX job_events_job ON job_events (job_id, id);

-- Bis zu welchem Eintrag eine Person den Verlauf gelesen hat.
CREATE TABLE job_reads (
  job_id INTEGER NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  last_event_id INTEGER NOT NULL,
  PRIMARY KEY (job_id, user_id)
);

-- Bisherige Admin-Nachrichten werden zum ersten Eintrag im Verlauf.
INSERT INTO job_events (job_id, user_id, kind, body, created_at)
SELECT id, (SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1), 'comment', admin_note, updated_at
FROM jobs WHERE admin_note IS NOT NULL AND trim(admin_note) <> '';
ALTER TABLE jobs DROP COLUMN admin_note;

-- 3D: gewählte Spule aus der Inventar-App (items.id dort) und Verbrauch beim Fertigmelden.
ALTER TABLE jobs ADD COLUMN spool_id INTEGER;
ALTER TABLE jobs ADD COLUMN color_hex TEXT;
ALTER TABLE jobs ADD COLUMN filament_used_g REAL;
ALTER TABLE jobs ADD COLUMN filament_cost_eur REAL;
ALTER TABLE jobs ADD COLUMN filament_deducted INTEGER NOT NULL DEFAULT 0 CHECK (filament_deducted IN (0, 1));

-- Dateien: Volumen und Maße der Modelle (berechnet im Browser), gelöscht nach Aufbewahrungsfrist oder von Hand.
-- Die Zeile bleibt, damit das Archiv zeigt, was es gab.
ALTER TABLE job_files ADD COLUMN volume_cm3 REAL;
ALTER TABLE job_files ADD COLUMN size_x_mm REAL;
ALTER TABLE job_files ADD COLUMN size_y_mm REAL;
ALTER TABLE job_files ADD COLUMN size_z_mm REAL;
ALTER TABLE job_files ADD COLUMN deleted_at TEXT;

-- Web Push: ein Eintrag je Gerät/Browser.
CREATE TABLE push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_success_at TEXT
);
CREATE INDEX push_subscriptions_user ON push_subscriptions (user_id);

-- Persönliche API-Tokens für Skripte und KI-Agenten. Gespeichert wird nur der SHA-256.
CREATE TABLE api_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX api_tokens_user ON api_tokens (user_id);

-- Einstellungen der App (z. B. VAPID-Schlüssel für Web Push, beim ersten Bedarf erzeugt).
CREATE TABLE app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
