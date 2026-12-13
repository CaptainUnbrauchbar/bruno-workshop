-- Migration 0005: the inventory (locations, categories, items) moves into this database. The tables come from the
-- former inventory-app and are created here in their final form: the state after its migrations 0001–0009, in one
-- step. Its other tables (login_attempts, app_password, api_tokens, account_settings) are not carried over; sign-in
-- and tokens are the printing queue's own.
--
-- test/api/inventory/schema.test.ts compares this file with the nine original migrations (kept in
-- test/fixtures/inventory-migrations/): columns in the same order, defaults, CHECK constraints, foreign keys,
-- indexes and the starter categories must be identical. The rows themselves come over through
-- POST /api/admin/inventory/import, which keeps IDs and timestamps.
--
-- IDs are INTEGER PRIMARY KEY AUTOINCREMENT and are never reused: printed QR labels and jobs.spool_id point to them.

-- Storage locations, a tree (shelf › box › compartment).
CREATE TABLE locations (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL CHECK (length(trim(name)) > 0),
  parent_id  INTEGER REFERENCES locations(id) ON DELETE RESTRICT,
  notes      TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX idx_locations_parent ON locations(parent_id);

-- Items refer to their category by name (items.category, case-insensitive), not by id.
-- `fields`: the fields in the form (FieldDef objects). Filament categories always have nominal, empty and gross
-- weight on top (fixed in the code, not in this table). `summary`: keys for the chips on the card.
CREATE TABLE categories (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(name)) > 0),
  item_type  TEXT NOT NULL DEFAULT 'part' CHECK (item_type IN ('part', 'filament')),
  unit       TEXT NOT NULL DEFAULT 'Stk',
  estimate   INTEGER NOT NULL DEFAULT 0 CHECK (estimate IN (0, 1)),
  fields     TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(fields) AND json_type(fields) = 'array'),
  summary    TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(summary) AND json_type(summary) = 'array'),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (item_type <> 'filament' OR (unit = 'g' AND estimate = 0))
);

-- `quantity`: for filament the net weight left in g. `stock_level`: NULL = counted (quantity applies), otherwise an
-- estimate 'low' | 'medium' | 'high', for parts only. `price`: in euros, per unit for parts, for the whole spool for
-- filament; NULL = unknown. The last two columns stand at the end because the inventory-app added them later; the
-- order is kept so that both databases have the same layout.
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
  stock_level  TEXT
               CHECK (stock_level IS NULL OR (stock_level IN ('low', 'medium', 'high') AND item_type = 'part')),
  price        REAL CHECK (price IS NULL OR price >= 0),
  CHECK (item_type <> 'filament' OR unit = 'g')
);
CREATE INDEX idx_items_location ON items(location_id);
CREATE INDEX idx_items_type     ON items(item_type);
CREATE INDEX idx_items_category ON items(category);

-- Starter categories, exactly as the inventory-app has them after its data migrations (0004 and 0007): same order,
-- so the same IDs 1–10, and the same JSON text. "Filament" and "Sonstiges" are built in: the app does not let them
-- be renamed or deleted, and "Sonstiges" stays the stored value in every language. One statement, so that all rows
-- get the same timestamp (the import takes untouched starter categories for an empty inventory).
INSERT INTO categories (name, item_type, unit, estimate, fields, summary) VALUES
  ('Schrauben', 'part', 'Stk', 1,
   '[{"key":"gewinde","label":"Gewinde","kind":"select","options":["M2","M2.5","M3","M4","M5","M6","M8"]},{"key":"laenge_mm","label":"Länge","kind":"number","unit":"mm"},{"key":"kopfform","label":"Kopfform","kind":"select","options":["Zylinderkopf","Senkkopf","Linsenkopf","Flachkopf","Sechskant"]},{"key":"antrieb","label":"Antrieb","kind":"select","options":["Innensechskant","Torx","Kreuzschlitz"]},{"key":"norm","label":"Norm","kind":"text"},{"key":"material","label":"Material","kind":"select","options":["Edelstahl A2","Edelstahl A4","Stahl verzinkt","Stahl 12.9 schwarz","Messing","Nylon"]}]',
   '["gewinde","laenge_mm","kopfform","material"]'),
  ('Muttern', 'part', 'Stk', 1,
   '[{"key":"gewinde","label":"Gewinde","kind":"select","options":["M2","M2.5","M3","M4","M5","M6","M8"]},{"key":"form","label":"Form","kind":"select","options":["Sechskant","Stopmutter","Vierkant","Hutmutter","Nutenstein"]},{"key":"material","label":"Material","kind":"select","options":["Edelstahl A2","Edelstahl A4","Stahl verzinkt","Stahl 12.9 schwarz","Messing","Nylon"]}]',
   '["gewinde","form","material"]'),
  ('Unterlegscheiben', 'part', 'Stk', 1,
   '[{"key":"gewinde","label":"Gewinde","kind":"select","options":["M2","M2.5","M3","M4","M5","M6","M8"]},{"key":"aussendurchmesser_mm","label":"Außendurchmesser","kind":"number","unit":"mm"},{"key":"material","label":"Material","kind":"select","options":["Edelstahl A2","Edelstahl A4","Stahl verzinkt","Stahl 12.9 schwarz","Messing","Nylon"]}]',
   '["gewinde","aussendurchmesser_mm","material"]'),
  ('Einschmelzgewinde', 'part', 'Stk', 1,
   '[{"key":"gewinde","label":"Gewinde","kind":"select","options":["M2","M2.5","M3","M4","M5","M6","M8"]},{"key":"laenge_mm","label":"Länge","kind":"number","unit":"mm"},{"key":"aussendurchmesser_mm","label":"Außendurchmesser","kind":"number","unit":"mm"},{"key":"material","label":"Material","kind":"select","options":["Edelstahl A2","Edelstahl A4","Stahl verzinkt","Stahl 12.9 schwarz","Messing","Nylon"]}]',
   '["gewinde","laenge_mm","aussendurchmesser_mm"]'),
  ('Magnete', 'part', 'Stk', 0,
   '[{"key":"form","label":"Form","kind":"select","options":["Scheibe","Quader","Ring","Kugel"]},{"key":"durchmesser_mm","label":"Durchmesser","kind":"number","unit":"mm"},{"key":"hoehe_mm","label":"Höhe","kind":"number","unit":"mm"},{"key":"laenge_mm","label":"Länge","kind":"number","unit":"mm"},{"key":"breite_mm","label":"Breite","kind":"number","unit":"mm"},{"key":"guete","label":"Güte","kind":"text"},{"key":"kraft_kg","label":"Haftkraft","kind":"number","unit":"kg"}]',
   '["form","durchmesser_mm","hoehe_mm","guete"]'),
  ('Stellringe', 'part', 'Stk', 0,
   '[{"key":"innendurchmesser_mm","label":"Innendurchmesser","kind":"number","unit":"mm"},{"key":"aussendurchmesser_mm","label":"Außendurchmesser","kind":"number","unit":"mm"},{"key":"breite_mm","label":"Breite","kind":"number","unit":"mm"},{"key":"befestigung","label":"Befestigung","kind":"text"},{"key":"material","label":"Material","kind":"select","options":["Edelstahl A2","Edelstahl A4","Stahl verzinkt","Stahl 12.9 schwarz","Messing","Nylon"]}]',
   '["innendurchmesser_mm","breite_mm","material"]'),
  ('Spindeln', 'part', 'Stk', 0,
   '[{"key":"gewinde","label":"Gewinde","kind":"text"},{"key":"durchmesser_mm","label":"Durchmesser","kind":"number","unit":"mm"},{"key":"steigung_mm","label":"Steigung","kind":"number","unit":"mm"},{"key":"laenge_mm","label":"Länge","kind":"number","unit":"mm"},{"key":"material","label":"Material","kind":"select","options":["Edelstahl A2","Edelstahl A4","Stahl verzinkt","Stahl 12.9 schwarz","Messing","Nylon"]},{"key":"mutter","label":"Mutter","kind":"text"}]',
   '["gewinde","laenge_mm","material"]'),
  ('Lager', 'part', 'Stk', 0,
   '[{"key":"bezeichnung","label":"Bezeichnung","kind":"text"},{"key":"innendurchmesser_mm","label":"Innendurchmesser","kind":"number","unit":"mm"},{"key":"aussendurchmesser_mm","label":"Außendurchmesser","kind":"number","unit":"mm"},{"key":"breite_mm","label":"Breite","kind":"number","unit":"mm"}]',
   '["bezeichnung","innendurchmesser_mm","aussendurchmesser_mm","breite_mm"]'),
  ('Filament', 'filament', 'g', 0,
   '[{"key":"material","label":"Material","kind":"select","options":["PLA","PLA Matte","PETG","PETG Matte","TPU","ABS","ASA","PA","PC"]},{"key":"zusatz","label":"Zusatz","kind":"text"},{"key":"hersteller","label":"Hersteller","kind":"text"},{"key":"farbe_name","label":"Farbe","kind":"text"},{"key":"farbe_hex","label":"Farbwert","kind":"color"},{"key":"durchmesser_mm","label":"Durchmesser","kind":"number","unit":"mm","default":1.75},{"key":"temp_duese","label":"Düsentemperatur","kind":"number","unit":"°C"},{"key":"temp_bett","label":"Betttemperatur","kind":"number","unit":"°C"}]',
   '["material","farbe_name","hersteller","durchmesser_mm"]'),
  ('Sonstiges', 'part', 'Stk', 0,
   '[]',
   '[]');
