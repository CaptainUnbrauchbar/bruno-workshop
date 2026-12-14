-- Migration 0001: base schema for locations and items.
-- Never change afterwards – schema changes always go into a new file 0002_….sql.

CREATE TABLE locations (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL CHECK (length(trim(name)) > 0),
  parent_id  INTEGER REFERENCES locations(id) ON DELETE RESTRICT,
  notes      TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX idx_locations_parent ON locations(parent_id);

CREATE TABLE items (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  item_type    TEXT NOT NULL CHECK (item_type IN ('part', 'filament')),
  name         TEXT NOT NULL CHECK (length(trim(name)) > 0),
  category     TEXT NOT NULL DEFAULT 'Sonstiges',
  location_id  INTEGER REFERENCES locations(id) ON DELETE RESTRICT,
  quantity     REAL NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  min_quantity REAL CHECK (min_quantity IS NULL OR min_quantity >= 0),
  unit         TEXT NOT NULL DEFAULT 'Stk',
  image_key    TEXT,
  notes        TEXT,
  attributes   TEXT NOT NULL DEFAULT '{}'
               CHECK (json_valid(attributes) AND json_type(attributes) = 'object'),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (item_type <> 'filament' OR unit = 'g')
);
CREATE INDEX idx_items_location ON items(location_id);
CREATE INDEX idx_items_type     ON items(item_type);
CREATE INDEX idx_items_category ON items(category);
