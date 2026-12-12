-- Migration 0003: Aufträge, die über ein API-Token eingereicht wurden, sind in der Warteschlange nachrangig.
-- Neue Aufträge aus der App reihen sich vor ihnen ein (hinter den letzten wartenden App-Auftrag).
ALTER TABLE jobs ADD COLUMN via_api INTEGER NOT NULL DEFAULT 0 CHECK (via_api IN (0, 1));
