-- Migration 0013: a filament booking of the bridge assigned to a spool afterwards (to-do spool-usage-view).
--
-- A booking that named no spool (`unassigned`) or a spool that no longer exists (`spool_missing`) deducted nothing.
-- An admin can assign it to a spool in the inventory afterwards; it is then deducted once, like a booking that came
-- with its spool. These columns record who did it and when, and which spool the bridge had named, so that the
-- usage of a spool tells a booking of the bridge from one an admin assigned.
--
-- Adds columns and indexes, changes and deletes no row.

-- The admin who assigned the booking to its spool; NULL for a booking that came with its spool (or once that
-- account is gone).
ALTER TABLE bridge_bookings ADD COLUMN assigned_by INTEGER REFERENCES users (id) ON DELETE SET NULL;
-- When it was assigned; NULL for a booking that came with its spool.
ALTER TABLE bridge_bookings ADD COLUMN assigned_at TEXT;
-- The spool the bridge had named, when it no longer existed (`spool_missing`); NULL for one that named none.
ALTER TABLE bridge_bookings ADD COLUMN original_spool_id INTEGER;
-- Whether an assignment took the grams off the spool: 1, or 0 when the person recorded it without deducting (the
-- spool was weighed after the print, so the weighing holds those grams already); NULL for a booking that came
-- with its spool, whose status says it.
ALTER TABLE bridge_bookings ADD COLUMN deducted INTEGER;

-- When a spool was last weighed: by `weigh`, or by a gross weight typed into its form. Assigning a booking from
-- before that moment would count its grams twice; the dialog asks then.
ALTER TABLE items ADD COLUMN weighed_at TEXT;

-- The bookings that wait for a spool, newest first: the notice in the head of the item list counts them on every
-- visit, and the cost must not grow with every booking ever stored.
CREATE INDEX bridge_bookings_open ON bridge_bookings (occurred_at, received_at)
  WHERE status IN ('unassigned', 'spool_missing');

-- The bookings of one spool, newest first (its usage on the item page lists at most 200 of them and stops there).
-- It replaces the index by the time of arrival, which no query orders by: one index less to write per booking.
CREATE INDEX bridge_bookings_spool_time ON bridge_bookings (spool_id, occurred_at, received_at);
DROP INDEX bridge_bookings_spool;
