-- Settings of the (only) account, at most one row. `language` NULL = the instance default from
-- app.config.ts. Not in the export and not in the backups (like app_password and api_tokens).
CREATE TABLE account_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  language TEXT CHECK (language IN ('en', 'de')),
  updated_at TEXT NOT NULL
);
