-- Migration 0003: Login-Sperre. Fehlversuche je IP in einem 15-Minuten-Fenster (siehe services/auth.ts).

CREATE TABLE login_attempts (
  ip TEXT PRIMARY KEY,
  failures INTEGER NOT NULL DEFAULT 0,
  window_start TEXT NOT NULL
);
