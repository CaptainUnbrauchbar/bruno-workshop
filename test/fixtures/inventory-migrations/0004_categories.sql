-- Migration 0004: Kategorien in der DB, damit man sie in der App anlegen und ändern kann.
-- Teile verweisen weiter über den Namen (items.category, ohne Beachtung der Groß-/Kleinschreibung).
-- `fields`: Felder im Formular (FieldDef-Objekte). Bei Filament-Kategorien kommen Nenn-, Leer- und
-- Bruttogewicht immer dazu (fest im Code, nicht in dieser Tabelle). `summary`: Keys für die Chips der Card.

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

-- Startbestand: die bisherigen Vorlagen aus src/shared/categories.ts.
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
   '[{"key":"material","label":"Material","kind":"select","options":["PLA","PETG","TPU","ABS","ASA","PA","PC"]},{"key":"hersteller","label":"Hersteller","kind":"text"},{"key":"farbe_name","label":"Farbe","kind":"text"},{"key":"farbe_hex","label":"Farbwert","kind":"color"},{"key":"durchmesser_mm","label":"Durchmesser","kind":"number","unit":"mm","default":1.75},{"key":"temp_duese","label":"Düsentemperatur","kind":"number","unit":"°C"},{"key":"temp_bett","label":"Betttemperatur","kind":"number","unit":"°C"}]',
   '["material","farbe_name","hersteller","durchmesser_mm"]'),
  ('Sonstiges', 'part', 'Stk', 0,
   '[]',
   '[]');

-- Kategorien, die Teile schon benutzen, ohne Felder übernehmen.
INSERT OR IGNORE INTO categories (name, item_type, unit)
SELECT min(category),
       CASE WHEN min(item_type) = 'filament' AND max(item_type) = 'filament' THEN 'filament' ELSE 'part' END,
       CASE WHEN min(item_type) = 'filament' AND max(item_type) = 'filament' THEN 'g' ELSE 'Stk' END
FROM items
GROUP BY category COLLATE NOCASE;
