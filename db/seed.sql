-- Beispieldaten für die lokale Entwicklung und die API-Tests (feste IDs). Nicht für Produktion.
-- Anmeldung: Admin / 1234 (Admin), Max / 1111, Lea / 2222, Tom / 3333 (deaktiviert).
-- The admin's PIN is from before admins needed 8 characters: signing in still works, a new one must be longer.
-- Requests and inventory (further down) belong together: job #1 is printed from spool #7.
-- Hashes erzeugt mit `node scripts/create-user.ts --name … --pin … --print-sql`.

INSERT INTO users (id, name, pin_hash, role, active, created_at, updated_at, last_login_at) VALUES
  (1, 'Admin', 'pbkdf2-sha256$10000$HrLnrUF9Nu5W0VRn7oUAXw$WmJU_Dk2yR-j68F_IzIfcy0O1_5Rmp_5Ddepmt3EKP0', 'admin', 1, '2026-12-01T10:00:00Z', '2026-12-01T10:00:00Z', NULL),
  (2, 'Max', 'pbkdf2-sha256$10000$gfs7M3v6MrBGiq8tFBBqHQ$g9UKC582tqMiHT-QjJEMRfQ3vra8BLOAdk_89qkNeRI', 'user', 1, '2026-12-01T10:05:00Z', '2026-12-01T10:05:00Z', NULL),
  (3, 'Lea', 'pbkdf2-sha256$10000$CuzYgydl2kBMX2hpUDtZ_A$tnjR_kVdtVImMNhdtZAa6a1npF0JATwrKcdMbuI5yTI', 'user', 1, '2026-12-01T10:06:00Z', '2026-12-01T10:06:00Z', NULL),
  (4, 'Tom', 'pbkdf2-sha256$10000$NTalsouMjqBdRbGk_HB4Yg$QhAR69zrIHqyEv-xT2bT9cMB24u21f2j7TVhh3bB50U', 'user', 0, '2026-12-01T10:07:00Z', '2026-12-05T18:00:00Z', NULL);

-- 3D: #1 wird gedruckt; Warteschlange #2 (Platz 1), #3 (Platz 2), #4 (Platz 3). Papier: #5 (Platz 1).
INSERT INTO jobs (id, user_id, printer, status, title, description, links, quantity, material, color, paper_size,
                  color_mode, duplex, needed_by, queue_pos, created_at, updated_at, status_changed_at,
                  started_at, finished_at) VALUES
  (1, 2, '3d', 'printing', 'Handyhalterung fürs Fahrrad', 'Für einen 31,8-mm-Lenker. Bitte stabil drucken, das Handy wiegt ca. 200 g.',
   '[{"url":"https://www.printables.com/model/100000-handyhalterung","label":"Vorlage"}]', 1, 'PETG', 'Schwarz', NULL,
   NULL, NULL, NULL, 1, '2026-12-10T09:00:00Z', '2026-12-12T08:00:00Z', '2026-12-12T08:00:00Z',
   '2026-12-12T08:00:00Z', NULL),
  (2, 3, '3d', 'queued', 'Ersatz-Clip für Rollo', 'Der Clip am Rollo im Wohnzimmer ist abgebrochen. Maße: 32 × 12 × 6 mm. Foto vom alten Clip folgt.',
   '[]', 2, 'PLA', 'Weiß', NULL, NULL, NULL, '2026-12-20', 2, '2026-12-10T18:30:00Z', '2026-12-10T18:30:00Z',
   '2026-12-10T18:30:00Z', NULL, NULL),
  (3, 2, '3d', 'queued', 'Kabelhalter für den Schreibtisch', 'Fünf Stück, zum Ankleben an die Tischkante.',
   '[{"url":"https://www.thingiverse.com/thing:200000","label":null}]', 5, 'PLA', 'any', NULL, NULL, NULL, NULL, 3,
   '2026-12-11T12:00:00Z', '2026-12-11T12:00:00Z', '2026-12-11T12:00:00Z', NULL, NULL),
  (4, 1, '3d', 'queued', 'Kalibrierwürfel', 'Testdruck nach dem Düsenwechsel.', '[]', 1, 'PLA', 'Grau', NULL, NULL, NULL,
   NULL, 4, '2026-12-12T07:00:00Z', '2026-12-12T07:00:00Z', '2026-12-12T07:00:00Z', NULL, NULL),
  (5, 3, 'paper', 'queued', 'Bewerbungsunterlagen', 'Anschreiben und Lebenslauf, 3 Seiten. PDF lade ich hoch.', '[]', 2,
   NULL, NULL, 'A4', 'color', 1, '2026-12-15', 1, '2026-12-11T20:00:00Z', '2026-12-11T20:00:00Z',
   '2026-12-11T20:00:00Z', NULL, NULL),
  (6, 2, 'paper', 'done', 'Konzertkarten', 'Zwei E-Tickets, je eine Seite.', '[]', 1, NULL, NULL, 'A4', 'bw', 0, NULL,
   1, '2026-12-09T15:00:00Z', '2026-12-09T19:00:00Z', '2026-12-09T19:00:00Z',
   '2026-12-09T18:55:00Z', '2026-12-09T19:00:00Z'),
  (7, 3, '3d', 'picked_up', 'Schlüsselanhänger mit Namen', 'Mit dem Namen „Lea“, ca. 5 cm lang.', '[]', 1, 'PLA', 'Rot',
   NULL, NULL, NULL, NULL, 1, '2026-12-02T10:00:00Z', '2026-12-04T17:00:00Z', '2026-12-04T17:00:00Z',
   '2026-12-03T09:00:00Z', '2026-12-03T12:00:00Z'),
  (8, 2, '3d', 'rejected', 'Drachenmodell 40 cm', 'Das große Modell aus dem Link, bitte in einem Stück.',
   '[{"url":"https://www.printables.com/model/300000-drache","label":"Drache"}]', 1, 'PLA', 'Grün', NULL, NULL, NULL,
   NULL, 1, '2026-12-05T11:00:00Z',
   '2026-12-05T13:00:00Z', '2026-12-05T13:00:00Z', NULL, '2026-12-05T13:00:00Z');

-- Verlauf: Statuswechsel und Nachrichten. Max hat #6 (Nachricht 4) noch nicht gelesen, Lea hat #7 gelesen.
INSERT INTO job_events (id, job_id, user_id, kind, status, body, created_at) VALUES
  (1, 1, 1, 'status', 'printing', NULL, '2026-12-12T08:00:00Z'),
  (2, 2, 3, 'comment', NULL, 'Geht auch ein anderes Weiß, Hauptsache stabil.', '2026-12-10T18:35:00Z'),
  (3, 6, 1, 'status', 'printing', NULL, '2026-12-09T18:55:00Z'),
  (4, 6, 1, 'status', 'done', 'Liegt auf dem Schreibtisch im Flur.', '2026-12-09T19:00:00Z'),
  (5, 7, 1, 'status', 'done', NULL, '2026-12-03T12:00:00Z'),
  (6, 7, 1, 'status', 'picked_up', NULL, '2026-12-04T17:00:00Z'),
  (7, 8, 1, 'status', 'rejected', 'Zu groß für den Drucker (max. 22 cm). Kannst du es geteilt hochladen?',
   '2026-12-05T13:00:00Z');

INSERT INTO job_reads (job_id, user_id, last_event_id) VALUES (7, 3, 6), (2, 3, 2), (8, 2, 7);

UPDATE jobs SET filament_used_g = 6, filament_cost_eur = 0.12 WHERE id = 7;
-- Max picked the spool "PETG Schwarz" (inventory item 7 below) for his job.
UPDATE jobs SET spool_id = 7, color_hex = '#1A1A1A' WHERE id = 1;

-- ---------------------------------------------------------------------------------------------------------
-- Inventory (admin section): 3 locations, 8 items, fixed IDs. The ten starter categories come from migration 0005.
-- Prices in euros: parts per piece, filament per spool (relative to nenngewicht_g). The other items have none.
-- ---------------------------------------------------------------------------------------------------------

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

UPDATE items SET price = CASE id WHEN 1 THEN 0.08 WHEN 6 THEN 0.45 WHEN 7 THEN 22.99 WHEN 8 THEN 24.99 END
WHERE id IN (1, 6, 7, 8);
