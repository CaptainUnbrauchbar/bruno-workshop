-- Migration 0013: a filament booking of the bridge assigned to a spool afterwards (to-do spool-usage-view).
--
-- A booking that named no spool (`unassigned`) or a spool that no longer exists (`spool_missing`) deducted nothing.
-- An admin can assign it to a spool in the inventory afterwards; it is then deducted once, like a booking that came
-- with its spool. These columns record who did it and when, and which spool the bridge had named, so that the
-- usage of a spool tells a booking of the bridge from one an admin assigned.
--
-- Adds three columns, changes and deletes no row.

-- The admin who assigned the booking to its spool; NULL for a booking that came with its spool (or once that
-- account is gone).
ALTER TABLE bridge_bookings ADD COLUMN assigned_by INTEGER REFERENCES users (id) ON DELETE SET NULL;
-- When it was assigned; NULL for a booking that came with its spool.
ALTER TABLE bridge_bookings ADD COLUMN assigned_at TEXT;
-- The spool the bridge had named, when it no longer existed (`spool_missing`); NULL for one that named none.
ALTER TABLE bridge_bookings ADD COLUMN original_spool_id INTEGER;
