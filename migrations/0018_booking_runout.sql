-- Migration 0018: which part of a print a filament booking covers, and the run-out that ended it (to-do
-- print-multi-spool-runout).
--
-- A print whose filament ran out in the middle is booked per spool. The bridge says from which layer to which each
-- booking goes, when and where the spool ran out, and whether a person at the printer answered "was the spool empty?".
-- Yes: the booking takes its grams off and what the inventory still had goes too, because the spool is empty whatever
-- was counted. Without an answer an admin gives it here afterwards, once.
--
-- Adds columns, changes and deletes no row.

-- The part of the print, for a print with more than one spool; NULL for a whole print, a layer NULL when not known.
ALTER TABLE bridge_bookings ADD COLUMN from_percent REAL;
ALTER TABLE bridge_bookings ADD COLUMN to_percent REAL;
ALTER TABLE bridge_bookings ADD COLUMN from_layer INTEGER;
ALTER TABLE bridge_bookings ADD COLUMN to_layer INTEGER;
-- The run-out that ended this part: when, where, and for how long the print waited (0: the printer went on by itself
-- from another slot, NULL: it never went on). NULL without a run-out.
ALTER TABLE bridge_bookings ADD COLUMN runout_at TEXT;
ALTER TABLE bridge_bookings ADD COLUMN runout_percent REAL;
ALTER TABLE bridge_bookings ADD COLUMN runout_layer INTEGER;
ALTER TABLE bridge_bookings ADD COLUMN runout_waited_seconds INTEGER;
-- The slot the print went on from, when it was another one.
ALTER TABLE bridge_bookings ADD COLUMN runout_next_ams_id INTEGER;
ALTER TABLE bridge_bookings ADD COLUMN runout_next_tray_id INTEGER;
-- Whether the spool was empty: 1, 0, or NULL while nobody answered.
ALTER TABLE bridge_bookings ADD COLUMN runout_empty INTEGER;
-- What the answer "empty" took off the spool on top of the grams of the print; NULL when nothing was corrected.
ALTER TABLE bridge_bookings ADD COLUMN corrected_g REAL;
-- Who answered in the app and when; NULL for an answer that came with the booking (or once that account is gone).
ALTER TABLE bridge_bookings ADD COLUMN answered_by INTEGER REFERENCES users (id) ON DELETE SET NULL;
ALTER TABLE bridge_bookings ADD COLUMN answered_at TEXT;
