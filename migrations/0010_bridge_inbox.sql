-- Migration 0010: the intake for the bridge (AP-27, AP-34, AP-47; the contract is docs/BRIDGE_APP_CHANNEL.md in
-- the umbrella repo `bruno`).
--
-- The bridge at the printer reports what happens on the machine: events of its jobs, filament bookings per spool
-- and the progress of a running print. It makes the id of every event and every booking itself; the app stores the
-- id and answers a repeat without a second effect. In these tables a "request" is a row of `jobs` (a friend's wish)
-- and a "job" is a machine job of the bridge, known here only by its id there.
--
-- Adds two columns and four tables, changes and deletes no row.

-- A token is `personal` (acts with the rights of its person, as every token so far) or `bridge` (the bridge's own:
-- /api/bridge/* and the inventory calls the bridge makes, nothing else). Existing tokens stay personal.
ALTER TABLE api_tokens ADD COLUMN kind TEXT NOT NULL DEFAULT 'personal' CHECK (kind IN ('personal', 'bridge'));

-- A line in the history of a request that an event of the bridge wrote carries the id of that event; a line a
-- person wrote has none. That tells a status change made by a person from one the machine reported, also after
-- the person's account is gone: an event that happened before a person set the status must not redo it.
ALTER TABLE job_events ADD COLUMN bridge_event_id TEXT;

-- The inbox: every event the app has acted on, by the bridge's id. No foreign key to the request: the id must
-- outlive the request, so that a repeat after its deletion is still a repeat.
CREATE TABLE bridge_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  -- The request and the machine job the event names; NULL for a notice without them.
  request_id INTEGER,
  job_id INTEGER,
  occurred_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  -- How the app answered the first time: applied (a job event ran its rule), recorded (a notice), ignored.
  result TEXT NOT NULL CHECK (result IN ('applied', 'recorded', 'ignored')),
  -- Why an event was ignored.
  reason TEXT,
  -- The status of the request before and after; equal when the event changed nothing.
  status_before TEXT,
  status_after TEXT,
  -- The event as understood (JSON), unknown fields dropped.
  payload TEXT NOT NULL
);
CREATE INDEX bridge_events_request ON bridge_events (request_id, received_at);

-- What the app heard about the machine jobs of a request, to show with it. A copy: the bridge owns its jobs.
-- The key includes the request, because a bridge that starts with a new database counts its jobs from 1 again.
CREATE TABLE bridge_jobs (
  request_id INTEGER NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  job_id INTEGER NOT NULL,
  filename TEXT,
  plate INTEGER,
  state TEXT NOT NULL CHECK (state IN ('printing', 'completed', 'failed', 'cancelled')),
  -- The bridge's reason for a failed job.
  failure_reason TEXT,
  -- What a person said at the plate confirmation, and when.
  outcome TEXT CHECK (outcome IN ('good', 'bad')),
  outcome_at TEXT,
  -- NULL: the app never saw this job start (it failed or was cancelled before it printed).
  started_at TEXT,
  ended_at TEXT,
  print_seconds INTEGER,
  -- Energy of the print and its electricity cost (AP-44); NULL until the bridge measures it.
  energy_wh REAL,
  energy_cost_eur REAL,
  energy_eur_per_kwh REAL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (request_id, job_id)
);

-- Filament bookings, one per spool and print. Only the bridge deducts filament. No foreign keys: a booking stays
-- when its request or its spool is deleted.
CREATE TABLE bridge_bookings (
  id TEXT PRIMARY KEY,
  job_id INTEGER NOT NULL,
  request_id INTEGER,
  -- The filament item; NULL when the slot had no spool assigned.
  spool_id INTEGER,
  grams REAL NOT NULL CHECK (grams > 0),
  -- booked: taken off the spool; unassigned: no spool was named; spool_missing: the spool no longer exists.
  status TEXT NOT NULL CHECK (status IN ('booked', 'unassigned', 'spool_missing')),
  -- How the print ended and the printed share the grams were scaled with.
  cause TEXT NOT NULL CHECK (cause IN ('completed', 'failed', 'cancelled')),
  share REAL,
  -- For display, as they were at the booking: the spool's name, material and colour, and its price.
  spool_name TEXT,
  material TEXT,
  color_hex TEXT,
  price_per_kg REAL,
  cost_eur REAL,
  -- Net weight of the spool before and after; NULL without a spool.
  spool_remaining_before REAL,
  spool_remaining_after REAL,
  filament_index INTEGER,
  ams_id INTEGER,
  tray_id INTEGER,
  occurred_at TEXT NOT NULL,
  received_at TEXT NOT NULL
);
CREATE INDEX bridge_bookings_request ON bridge_bookings (request_id);
CREATE INDEX bridge_bookings_spool ON bridge_bookings (spool_id, received_at);

-- The latest progress snapshot of a request's running job (AP-47): one row per request, replaced by every newer
-- snapshot. Stale by `received_at`, the app's own clock.
CREATE TABLE bridge_progress (
  request_id INTEGER PRIMARY KEY REFERENCES jobs (id) ON DELETE CASCADE,
  job_id INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('preparing', 'printing', 'paused', 'finished', 'failed', 'cancelled')),
  percent INTEGER,
  layer INTEGER,
  total_layers INTEGER,
  remaining_minutes INTEGER,
  expected_end_at TEXT,
  captured_at TEXT NOT NULL,
  received_at TEXT NOT NULL
);
