-- Migration 0012: a switch per push event and person (AP-40).
--
-- Every kind of push a person can get – the status of their own requests, and for admins what the printer reports
-- (print finished, paused, HMS error) – has a switch in More › Notifications. The defaults live in the code
-- (src/shared/pushEvents.ts); a row here is a switch the person set, so a default can change and a new kind of push
-- can come without touching the rows. The switches belong to the person, not to a device.
--
-- Adds one table, changes and deletes no row.

CREATE TABLE push_preferences (
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- The kind of push (`PUSH_EVENTS` in src/shared/pushEvents.ts).
  event TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, event)
);
