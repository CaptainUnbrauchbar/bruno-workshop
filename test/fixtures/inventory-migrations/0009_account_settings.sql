-- Einstellungen des (einzigen) Kontos, höchstens eine Zeile. `language` NULL = Standard der Instanz aus
-- app.config.ts. Nicht im Export und nicht in den Backups (wie app_password und api_tokens).
CREATE TABLE account_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  language TEXT CHECK (language IN ('en', 'de')),
  updated_at TEXT NOT NULL
);
