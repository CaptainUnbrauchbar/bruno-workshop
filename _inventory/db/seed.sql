-- Beispieldaten für die lokale Entwicklung (3 Orte, 8 Teile). Erwartet eine leere, migrierte DB:
-- am einfachsten `npm run db:reset`.

INSERT INTO locations (id, name, parent_id, notes) VALUES
  (1, 'Werkstattregal', NULL, 'Regal über der Werkbank'),
  (2, 'Sortimentskasten Schrauben', 1, 'Fächer A1–D6'),
  (3, 'Filament-Trockenbox', NULL, 'Mit Silikagel und Hygrometer');

INSERT INTO items (id, item_type, name, category, location_id, quantity, min_quantity, unit, notes, attributes) VALUES
  (1, 'part', 'Zylinderkopfschraube M3×10', 'Schrauben', 2, 180, 50, 'Stk', NULL,
   '{"gewinde":"M3","laenge_mm":10,"kopfform":"Zylinderkopf","antrieb":"Innensechskant","norm":"ISO 4762","material":"Edelstahl A2"}'),
  (2, 'part', 'Einschmelzgewinde M3', 'Einschmelzgewinde', 2, 35, 50, 'Stk', 'Mit Lötspitze bei 220 °C einsetzen',
   '{"gewinde":"M3","laenge_mm":5.7,"aussendurchmesser_mm":4.6,"material":"Messing"}'),
  (3, 'part', 'Neodym-Scheibenmagnet 6×3 mm', 'Magnete', 2, 40, 10, 'Stk', NULL,
   '{"form":"Scheibe","durchmesser_mm":6,"hoehe_mm":3,"guete":"N52","kraft_kg":1.0}'),
  (4, 'part', 'Stellring 8 mm', 'Stellringe', 1, 6, 4, 'Stk', NULL,
   '{"innendurchmesser_mm":8,"aussendurchmesser_mm":16,"breite_mm":8,"befestigung":"Madenschraube M4","material":"Stahl verzinkt"}'),
  (5, 'part', 'Trapezgewindespindel TR8×8, 300 mm', 'Spindeln', 1, 2, NULL, 'Stk', NULL,
   '{"gewinde":"TR8x8","durchmesser_mm":8,"steigung_mm":8,"laenge_mm":300,"material":"Edelstahl","mutter":"Messing-Flanschmutter"}'),
  (6, 'part', 'Kugellager 608ZZ', 'Lager', 1, 12, 4, 'Stk', NULL,
   '{"bezeichnung":"608ZZ","innendurchmesser_mm":8,"aussendurchmesser_mm":22,"breite_mm":7}'),
  (7, 'filament', 'PETG Schwarz', 'Filament', 3, 930, 200, 'g', NULL,
   '{"material":"PETG","hersteller":"eSUN","farbe_name":"Schwarz","farbe_hex":"#1A1A1A","durchmesser_mm":1.75,"nenngewicht_g":1000,"leergewicht_g":250,"bruttogewicht_g":1180,"temp_duese":240,"temp_bett":80}'),
  (8, 'filament', 'PLA Orange', 'Filament', 3, 165, 200, 'g', 'Fast leer – nachbestellen',
   '{"material":"PLA","hersteller":"Polymaker","farbe_name":"Orange","farbe_hex":"#F57C00","durchmesser_mm":1.75,"nenngewicht_g":1000,"leergewicht_g":230,"bruttogewicht_g":395,"temp_duese":210,"temp_bett":60}');

-- Kaufpreise in Euro: Bauteile je Stk, Filament je Spule (Bezug nenngewicht_g). Die übrigen Teile ohne Preis.
UPDATE items SET price = CASE id WHEN 1 THEN 0.08 WHEN 6 THEN 0.45 WHEN 7 THEN 22.99 WHEN 8 THEN 24.99 END
WHERE id IN (1, 6, 7, 8);
