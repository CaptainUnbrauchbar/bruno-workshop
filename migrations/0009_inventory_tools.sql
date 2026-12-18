-- Migration 0009: third top-level inventory kind `tool` (Werkzeug) alongside `part` and `filament`,
-- starter tool categories, and the `inventory.tool` read-only user permission.
--
-- Preserves every existing row, ID, timestamp, index and AUTOINCREMENT high-water mark (QR labels and
-- `jobs.spool_id` point to existing IDs, so rebuilt tables never lower `sqlite_sequence`).
-- Starter tool categories inherit the earliest category timestamp so an untouched fresh database still counts as
-- empty during an inventory import (`currentState` in `src/worker/services/inventory/import.ts`).

-- 1. Rebuild `categories` to allow `item_type = 'tool'` (counted only, never estimated).
CREATE TABLE categories_new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(name)) > 0),
  item_type  TEXT NOT NULL DEFAULT 'part' CHECK (item_type IN ('part', 'filament', 'tool')),
  unit       TEXT NOT NULL DEFAULT 'Stk',
  estimate   INTEGER NOT NULL DEFAULT 0 CHECK (estimate IN (0, 1)),
  fields     TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(fields) AND json_type(fields) = 'array'),
  summary    TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(summary) AND json_type(summary) = 'array'),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (item_type <> 'filament' OR unit = 'g'),
  CHECK (item_type = 'part' OR estimate = 0)
);

INSERT INTO categories_new (id, name, item_type, unit, estimate, fields, summary, created_at, updated_at)
  SELECT id, name, item_type, unit, estimate, fields, summary, created_at, updated_at FROM categories;

INSERT INTO categories_new (id, name, item_type, unit, estimate, fields, summary, created_at, updated_at)
  SELECT seq, '__seq_placeholder__', 'part', 'Stk', 0, '[]', '[]', '1970-01-01T00:00:00Z', '1970-01-01T00:00:00Z'
  FROM sqlite_sequence
  WHERE name = 'categories' AND seq > COALESCE((SELECT MAX(id) FROM categories_new), 0);
DELETE FROM categories_new WHERE name = '__seq_placeholder__' AND created_at = '1970-01-01T00:00:00Z';

DROP TABLE categories;
ALTER TABLE categories_new RENAME TO categories;

-- Starter tool categories (German data like migration 0005; "Werkzeug" is the built-in fallback for tools).
INSERT OR IGNORE INTO categories (name, item_type, unit, estimate, fields, summary, created_at, updated_at)
SELECT v.name, 'tool', 'Stk', 0, v.fields, v.summary, t.stamp, t.stamp
FROM (
  SELECT COALESCE((SELECT min(created_at) FROM categories), strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) AS stamp
) AS t
JOIN (
  SELECT 'Werkzeug' AS name,
         '[{"key":"hersteller","label":"Hersteller","kind":"text"},{"key":"modell","label":"Modell","kind":"text"},{"key":"groesse","label":"Größe","kind":"text"},{"key":"zustand","label":"Zustand","kind":"select","options":["Neu","Gut","Gebraucht","Defekt"]},{"key":"seriennummer","label":"Seriennummer","kind":"text"}]' AS fields,
         '["hersteller","modell","groesse","zustand"]' AS summary,
         1 AS ord
  UNION ALL
  SELECT 'Handwerkzeug',
         '[{"key":"art","label":"Art","kind":"select","options":["Schraubenschlüssel","Schraubendreher","Zange","Inbus / Torx","Messer / Schere","Hammer","Feile / Säge"]},{"key":"groesse","label":"Größe / Schlüsselweite","kind":"text"},{"key":"antrieb","label":"Antrieb","kind":"select","options":["Sechskant","Innensechskant","Torx","Kreuzschlitz","Schlitz","1/4\"","3/8\"","1/2\""]},{"key":"hersteller","label":"Hersteller","kind":"text"},{"key":"zustand","label":"Zustand","kind":"select","options":["Neu","Gut","Gebraucht","Defekt"]}]',
         '["art","groesse","hersteller","zustand"]',
         2
  UNION ALL
  SELECT 'Messwerkzeug',
         '[{"key":"art","label":"Art","kind":"select","options":["Multimeter","Messschieber","Bügelmessschraube","Oszilloskop","Thermometer","Waage","Maßband / Lineal","Wasserwaage"]},{"key":"hersteller","label":"Hersteller","kind":"text"},{"key":"modell","label":"Modell","kind":"text"},{"key":"messbereich","label":"Messbereich","kind":"text"},{"key":"genauigkeit","label":"Genauigkeit","kind":"text"},{"key":"stromversorgung","label":"Stromversorgung","kind":"select","options":["Keine","Batterie","Akku","USB","Netzteil"]},{"key":"zustand","label":"Zustand","kind":"select","options":["Neu","Gut","Gebraucht","Defekt"]}]',
         '["art","hersteller","modell","messbereich"]',
         3
  UNION ALL
  SELECT 'Elektrowerkzeug',
         '[{"key":"art","label":"Art","kind":"select","options":["Akkuschrauber","Bohrmaschine","Lötkolben / Lötstation","Heißluft","Dremel / Multitool","Schleifer","Säge","Heißklebepistole"]},{"key":"hersteller","label":"Hersteller","kind":"text"},{"key":"modell","label":"Modell","kind":"text"},{"key":"stromversorgung","label":"Stromversorgung","kind":"select","options":["230 V Netz","Akku 12 V","Akku 18 V","USB-C","Gas"]},{"key":"leistung_w","label":"Leistung","kind":"number","unit":"W"},{"key":"zustand","label":"Zustand","kind":"select","options":["Neu","Gut","Gebraucht","Defekt"]}]',
         '["art","hersteller","modell","stromversorgung"]',
         4
) AS v
ORDER BY v.ord;

-- 2. Rebuild `items` to allow `item_type = 'tool'` (keeping `stock_level` restricted to `part` and `unit = 'g'` for `filament`).
CREATE TABLE items_new (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  item_type    TEXT NOT NULL CHECK (item_type IN ('part', 'filament', 'tool')),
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
  stock_level  TEXT
               CHECK (stock_level IS NULL OR (stock_level IN ('low', 'medium', 'high') AND item_type = 'part')),
  price        REAL CHECK (price IS NULL OR price >= 0),
  CHECK (item_type <> 'filament' OR unit = 'g')
);

INSERT INTO items_new (id, item_type, name, category, location_id, quantity, min_quantity, unit, image_key, notes,
                       attributes, created_at, updated_at, stock_level, price)
  SELECT id, item_type, name, category, location_id, quantity, min_quantity, unit, image_key, notes,
         attributes, created_at, updated_at, stock_level, price FROM items;

INSERT INTO items_new (id, item_type, name, created_at, updated_at)
  SELECT seq, 'part', '__seq_placeholder__', '1970-01-01T00:00:00Z', '1970-01-01T00:00:00Z'
  FROM sqlite_sequence
  WHERE name = 'items' AND seq > COALESCE((SELECT MAX(id) FROM items_new), 0);
DELETE FROM items_new WHERE name = '__seq_placeholder__' AND created_at = '1970-01-01T00:00:00Z';

DROP TABLE items;
ALTER TABLE items_new RENAME TO items;

CREATE INDEX idx_items_location ON items(location_id);
CREATE INDEX idx_items_type     ON items(item_type);
CREATE INDEX idx_items_category ON items(category);
CREATE UNIQUE INDEX idx_items_nfc_uid ON items (json_extract(attributes, '$.nfc_uid'))
  WHERE json_extract(attributes, '$.nfc_uid') IS NOT NULL;
CREATE UNIQUE INDEX idx_items_bambu_tray_uuid ON items (json_extract(attributes, '$.bambu_tray_uuid'))
  WHERE json_extract(attributes, '$.bambu_tray_uuid') IS NOT NULL;

-- 3. Rebuild `user_permissions` to allow `inventory.tool`.
CREATE TABLE user_permissions_new (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL CHECK (permission IN ('inventory.part', 'inventory.filament', 'inventory.tool', 'api_tokens')),
  PRIMARY KEY (user_id, permission)
) WITHOUT ROWID;

INSERT INTO user_permissions_new (user_id, permission)
  SELECT user_id, permission FROM user_permissions;

DROP TABLE user_permissions;
ALTER TABLE user_permissions_new RENAME TO user_permissions;
