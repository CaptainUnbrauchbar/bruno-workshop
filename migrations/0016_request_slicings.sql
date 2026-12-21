-- Migration 0016: slicing for users (to-do `slicing-for-users`; docs/SLICING_CHANNEL.md in the umbrella repo). A
-- person with the permission `slicing.own` slices their own 3D request through the app; the bridge slices over its
-- control channel and reports the end as the event `slicing_ended`. One row per slicing the app asked for:
--
--   status         requested (sent, the bridge has not answered yet), waiting (in the bridge's line), fetching,
--                  slicing, importing, done, failed, cancelled, discarded (the result is no longer wanted)
--   position       while waiting: the place in the bridge's line (1 = next)
--   params_json    what was asked for: profile_id, filament (spool or material), rotate, orient, replaces_job_id
--   result_json    from `slicing_ended`: profile, filament, nozzle, plate type, the figures, whether a preview is there
--   error_json     { code, message: { en, de }, detail }; warnings_json: [ the same ]
--   job_id         the bridge's job the result became, on hold for an admin to release
--   preview_key    the gzipped layer preview in R2 (FILES, `slicings/<id>.blp.gz`)
--   superseded     1 once a newer result of the same request and file replaced it
--   outdated       why the result no longer fits the request (spool_changed, file_deleted, request_changed)
--
-- Additive: one new table. The rows go with their request; the route deletes their previews first.

CREATE TABLE request_slicings (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  request_id INTEGER NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  file_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN (
    'requested', 'waiting', 'fetching', 'slicing', 'importing', 'done', 'failed', 'cancelled', 'discarded'
  )),
  status_since TEXT NOT NULL,
  created_at TEXT NOT NULL,
  ended_at TEXT,
  position INTEGER,
  fetched_bytes INTEGER,
  total_bytes INTEGER,
  params_json TEXT NOT NULL,
  result_json TEXT,
  error_json TEXT,
  warnings_json TEXT NOT NULL DEFAULT '[]',
  bridge_slicing_id TEXT,
  job_id INTEGER,
  cost_eur REAL,
  preview_key TEXT,
  superseded INTEGER NOT NULL DEFAULT 0 CHECK (superseded IN (0, 1)),
  outdated TEXT
);

CREATE INDEX request_slicings_request ON request_slicings (request_id, created_at);
CREATE INDEX request_slicings_user ON request_slicings (user_id, created_at);
-- One slicing under way per person.
CREATE UNIQUE INDEX request_slicings_one_open ON request_slicings (user_id)
  WHERE status IN ('requested', 'waiting', 'fetching', 'slicing', 'importing');
