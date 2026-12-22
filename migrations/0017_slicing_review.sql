-- Migration 0017: slicing for users, the fixes of its review (to-do `slicing-review-fixes`; docs/SLICING_CHANNEL.md
-- in the umbrella repo). Two tables, one column, one trigger, and what the versions before left lying about; nothing
-- is deleted.
--
-- slicing_cleanup   what is left to do for a slicing nobody wants any more. No foreign key: it has to survive the
--                   request. A row goes once both `tell_bridge` and `delete_preview` are 0.
--   tell_bridge     1 until the bridge confirmed the discard (`slicing.discarded`); sent after every `hello`
--   running         1 while the bridge was slicing it when it was given up: until its end the person's one-at-a-time
--                   limit counts it (at most as long as a slicing may take)
--   delete_preview  1 until its preview in R2 is deleted
-- slicing_starts    one row per slicing asked for, for the limit per day: `request_slicings` goes with its request
-- begun_at          when the bridge began it (left its line), by the app's clock: the timeout counts from here

CREATE TABLE slicing_cleanup (
  slicing_id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  running INTEGER NOT NULL DEFAULT 0 CHECK (running IN (0, 1)),
  tell_bridge INTEGER NOT NULL DEFAULT 1 CHECK (tell_bridge IN (0, 1)),
  delete_preview INTEGER NOT NULL DEFAULT 1 CHECK (delete_preview IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE TABLE slicing_starts (
  slicing_id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX slicing_starts_user ON slicing_starts (user_id, created_at);
INSERT INTO slicing_starts (slicing_id, user_id, created_at)
  SELECT id, user_id, created_at FROM request_slicings;

ALTER TABLE request_slicings ADD COLUMN begun_at TEXT;

-- What nobody wants any more from before this migration. A discard then had one try, and a slicing given up while it
-- ran could still become a job: the bridge is told once more (it answers for one it does not know as well), and the
-- previews go. Of a result a newer one replaced only the preview is left: the bridge replaced its job itself.
INSERT INTO slicing_cleanup (slicing_id, user_id, tell_bridge, delete_preview, created_at)
  SELECT id, user_id, 1, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now') FROM request_slicings
  WHERE status IN ('discarded', 'cancelled');
INSERT INTO slicing_cleanup (slicing_id, user_id, tell_bridge, delete_preview, created_at)
  SELECT id, user_id, 0, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now') FROM request_slicings
  WHERE status = 'done' AND superseded = 1;
UPDATE request_slicings SET preview_key = NULL
  WHERE status IN ('discarded', 'cancelled') OR (status = 'done' AND superseded = 1);

-- However a request goes (withdrawn, deleted by an admin, with its person): its slicings leave their cleanup behind,
-- in the same transaction.
CREATE TRIGGER request_slicings_deleted AFTER DELETE ON request_slicings
BEGIN
  INSERT INTO slicing_cleanup (slicing_id, user_id, running, tell_bridge, delete_preview, created_at)
  VALUES (
    OLD.id, OLD.user_id, OLD.status IN ('fetching', 'slicing', 'importing'), 1, 1,
    strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
  )
  ON CONFLICT (slicing_id) DO UPDATE SET tell_bridge = 1, delete_preview = 1;
END;
