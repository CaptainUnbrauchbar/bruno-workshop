-- Sample data for local development and the API tests (fixed IDs). Not for production.
-- Sign-in: Admin / 1234 (admin), Max / 1111 (API tokens), Lea / 2222 (reads filament), Tom / 3333 (deactivated).
-- The admin's PIN is from before admins needed 8 characters: signing in still works, a new one must be longer.
-- Requests and inventory (further down) belong together: job #1 is printed from spool #7.
-- Hashes generated with `node scripts/create-user.ts --name … --pin … --print-sql`.

INSERT INTO users (id, name, pin_hash, role, active, created_at, updated_at, last_login_at) VALUES
  (1, 'Admin', 'pbkdf2-sha256$10000$HrLnrUF9Nu5W0VRn7oUAXw$WmJU_Dk2yR-j68F_IzIfcy0O1_5Rmp_5Ddepmt3EKP0', 'admin', 1, '2026-12-01T10:00:00Z', '2026-12-01T10:00:00Z', NULL),
  (2, 'Max', 'pbkdf2-sha256$10000$gfs7M3v6MrBGiq8tFBBqHQ$g9UKC582tqMiHT-QjJEMRfQ3vra8BLOAdk_89qkNeRI', 'user', 1, '2026-12-01T10:05:00Z', '2026-12-01T10:05:00Z', NULL),
  (3, 'Lea', 'pbkdf2-sha256$10000$CuzYgydl2kBMX2hpUDtZ_A$tnjR_kVdtVImMNhdtZAa6a1npF0JATwrKcdMbuI5yTI', 'user', 1, '2026-12-01T10:06:00Z', '2026-12-01T10:06:00Z', NULL),
  (4, 'Tom', 'pbkdf2-sha256$10000$NTalsouMjqBdRbGk_HB4Yg$QhAR69zrIHqyEv-xT2bT9cMB24u21f2j7TVhh3bB50U', 'user', 0, '2026-12-01T10:07:00Z', '2026-12-05T18:00:00Z', NULL);

-- Permissions beyond the role: everybody has the defaults of a new account (request both printers, see the place in
-- the queue and the camera on their own request); Max may also create API tokens, Lea may also read the filament
-- spools of the inventory.
INSERT INTO user_permissions (user_id, permission) VALUES
  (2, 'jobs.3d'), (2, 'jobs.paper'), (2, 'queue.position'), (2, 'camera.own'), (2, 'api_tokens'),
  (3, 'jobs.3d'), (3, 'jobs.paper'), (3, 'queue.position'), (3, 'camera.own'), (3, 'inventory.filament'),
  (4, 'jobs.3d'), (4, 'jobs.paper'), (4, 'queue.position'), (4, 'camera.own');

-- 3D: #1 is printing; queue #2 (place 1), #3 (place 2), #4 (place 3). Paper: #5 (place 1).
INSERT INTO jobs (id, user_id, printer, status, title, description, links, quantity, material, color, paper_size,
                  color_mode, duplex, needed_by, queue_pos, created_at, updated_at, status_changed_at,
                  started_at, finished_at) VALUES
  (1, 2, '3d', 'printing', 'Bike phone mount', 'For a 31.8 mm handlebar. Please print it sturdy, the phone weighs about 200 g.',
   '[{"url":"https://www.printables.com/model/100000-handyhalterung","label":"Original model"}]', 1, 'PETG', 'Black', NULL,
   NULL, NULL, NULL, 1, '2026-12-10T09:00:00Z', '2026-12-12T08:00:00Z', '2026-12-12T08:00:00Z',
   '2026-12-12T08:00:00Z', NULL),
  (2, 3, '3d', 'queued', 'Replacement clip for a roller blind', 'The clip on the living room roller blind broke off. Dimensions: 32 × 12 × 6 mm. Photo of the old clip to follow.',
   '[]', 2, 'PLA', 'White', NULL, NULL, NULL, '2026-12-20', 2, '2026-12-10T18:30:00Z', '2026-12-10T18:30:00Z',
   '2026-12-10T18:30:00Z', NULL, NULL),
  (3, 2, '3d', 'queued', 'Cable holders for the desk', 'Five of them, to stick to the edge of the desk.',
   '[{"url":"https://www.thingiverse.com/thing:200000","label":null}]', 5, 'PLA', 'any', NULL, NULL, NULL, NULL, 3,
   '2026-12-11T12:00:00Z', '2026-12-11T12:00:00Z', '2026-12-11T12:00:00Z', NULL, NULL),
  (4, 1, '3d', 'queued', 'Calibration cube', 'Test print after the nozzle change.', '[]', 1, 'PLA', 'Grey', NULL, NULL, NULL,
   NULL, 4, '2026-12-12T07:00:00Z', '2026-12-12T07:00:00Z', '2026-12-12T07:00:00Z', NULL, NULL),
  (5, 3, 'paper', 'queued', 'Application documents', 'Cover letter and CV, 3 pages. I will upload the PDF.', '[]', 2,
   NULL, NULL, 'A4', 'color', 1, '2026-12-15', 1, '2026-12-11T20:00:00Z', '2026-12-11T20:00:00Z',
   '2026-12-11T20:00:00Z', NULL, NULL),
  (6, 2, 'paper', 'done', 'Concert tickets', 'Two e-tickets, one page each.', '[]', 1, NULL, NULL, 'A4', 'bw', 0, NULL,
   1, '2026-12-09T15:00:00Z', '2026-12-09T19:00:00Z', '2026-12-09T19:00:00Z',
   '2026-12-09T18:55:00Z', '2026-12-09T19:00:00Z'),
  (7, 3, '3d', 'picked_up', 'Name key ring', 'With the name “Lea”, about 5 cm long.', '[]', 1, 'PLA', 'Red',
   NULL, NULL, NULL, NULL, 1, '2026-12-02T10:00:00Z', '2026-12-04T17:00:00Z', '2026-12-04T17:00:00Z',
   '2026-12-03T09:00:00Z', '2026-12-03T12:00:00Z'),
  (8, 2, '3d', 'rejected', 'Dragon model 40 cm', 'The large model from the link, please in one piece.',
   '[{"url":"https://www.printables.com/model/300000-drache","label":"Dragon"}]', 1, 'PLA', 'Green', NULL, NULL, NULL,
   NULL, 1, '2026-12-05T11:00:00Z',
   '2026-12-05T13:00:00Z', '2026-12-05T13:00:00Z', NULL, '2026-12-05T13:00:00Z');

-- History: status changes and messages. Max has not read #6 (message 4) yet, Lea has read #7.
INSERT INTO job_events (id, job_id, user_id, kind, status, body, created_at) VALUES
  (1, 1, 1, 'status', 'printing', NULL, '2026-12-12T08:00:00Z'),
  (2, 2, 3, 'comment', NULL, 'Any other white is fine, as long as it is sturdy.', '2026-12-10T18:35:00Z'),
  (3, 6, 1, 'status', 'printing', NULL, '2026-12-09T18:55:00Z'),
  (4, 6, 1, 'status', 'done', 'It is on the desk in the hallway.', '2026-12-09T19:00:00Z'),
  (5, 7, 1, 'status', 'done', NULL, '2026-12-03T12:00:00Z'),
  (6, 7, 1, 'status', 'picked_up', NULL, '2026-12-04T17:00:00Z'),
  (7, 8, 1, 'status', 'rejected', 'Too big for the printer (max. 22 cm). Could you upload it in several parts?',
   '2026-12-05T13:00:00Z');

INSERT INTO job_reads (job_id, user_id, last_event_id) VALUES (7, 3, 6), (2, 3, 2), (8, 2, 7);

UPDATE jobs SET filament_used_g = 6, filament_cost_eur = 0.12 WHERE id = 7;
-- Max picked the spool "PETG Black" (inventory item 7 below) for his job.
UPDATE jobs SET spool_id = 7, color_hex = '#1A1A1A' WHERE id = 1;

-- ---------------------------------------------------------------------------------------------------------
-- Inventory (admin section): 3 locations, 8 items, fixed IDs. The fourteen starter categories come from migrations 0005 and 0009; the UPDATEs below translate them.
-- Prices in euros: parts per piece, filament per spool (relative to nenngewicht_g). The other items have none.
-- ---------------------------------------------------------------------------------------------------------

INSERT INTO locations (id, name, parent_id, notes) VALUES
  (1, 'Workshop shelf', NULL, 'Shelf above the workbench'),
  (2, 'Screw assortment box', 1, 'Compartments A1–D6'),
  (3, 'Filament dry box', NULL, 'With silica gel and a hygrometer');

-- Starter categories (migration 0005 has them in German): English names, field labels and options, unit pcs.
-- The keys of the fields and the summary are stored identifiers and stay. "Filament" keeps its name, type, unit and options (only its labels are translated); "Sonstiges" stays as it is.
UPDATE categories SET name = 'Screws', unit = 'pcs',
  fields = '[{"key":"gewinde","label":"Thread","kind":"select","options":["M2","M2.5","M3","M4","M5","M6","M8"]},{"key":"laenge_mm","label":"Length","kind":"number","unit":"mm"},{"key":"kopfform","label":"Head type","kind":"select","options":["Socket head","Countersunk","Pan head","Flat head","Hex"]},{"key":"antrieb","label":"Drive","kind":"select","options":["Hex socket","Torx","Phillips"]},{"key":"norm","label":"Standard","kind":"text"},{"key":"material","label":"Material","kind":"select","options":["Stainless A2","Stainless A4","Zinc-plated steel","Black steel 12.9","Brass","Nylon"]}]',
  summary = '["gewinde","laenge_mm","kopfform","material"]'
WHERE name = 'Schrauben';

UPDATE categories SET name = 'Nuts', unit = 'pcs',
  fields = '[{"key":"gewinde","label":"Thread","kind":"select","options":["M2","M2.5","M3","M4","M5","M6","M8"]},{"key":"form","label":"Shape","kind":"select","options":["Hex","Nyloc","Square","Cap nut","T-slot nut"]},{"key":"material","label":"Material","kind":"select","options":["Stainless A2","Stainless A4","Zinc-plated steel","Black steel 12.9","Brass","Nylon"]}]',
  summary = '["gewinde","form","material"]'
WHERE name = 'Muttern';

UPDATE categories SET name = 'Washers', unit = 'pcs',
  fields = '[{"key":"gewinde","label":"Thread","kind":"select","options":["M2","M2.5","M3","M4","M5","M6","M8"]},{"key":"aussendurchmesser_mm","label":"Outer diameter","kind":"number","unit":"mm"},{"key":"material","label":"Material","kind":"select","options":["Stainless A2","Stainless A4","Zinc-plated steel","Black steel 12.9","Brass","Nylon"]}]',
  summary = '["gewinde","aussendurchmesser_mm","material"]'
WHERE name = 'Unterlegscheiben';

UPDATE categories SET name = 'Heat-set inserts', unit = 'pcs',
  fields = '[{"key":"gewinde","label":"Thread","kind":"select","options":["M2","M2.5","M3","M4","M5","M6","M8"]},{"key":"laenge_mm","label":"Length","kind":"number","unit":"mm"},{"key":"aussendurchmesser_mm","label":"Outer diameter","kind":"number","unit":"mm"},{"key":"material","label":"Material","kind":"select","options":["Stainless A2","Stainless A4","Zinc-plated steel","Black steel 12.9","Brass","Nylon"]}]',
  summary = '["gewinde","laenge_mm","aussendurchmesser_mm"]'
WHERE name = 'Einschmelzgewinde';

UPDATE categories SET name = 'Magnets', unit = 'pcs',
  fields = '[{"key":"form","label":"Shape","kind":"select","options":["Disc","Block","Ring","Sphere"]},{"key":"durchmesser_mm","label":"Diameter","kind":"number","unit":"mm"},{"key":"hoehe_mm","label":"Height","kind":"number","unit":"mm"},{"key":"laenge_mm","label":"Length","kind":"number","unit":"mm"},{"key":"breite_mm","label":"Width","kind":"number","unit":"mm"},{"key":"guete","label":"Grade","kind":"text"},{"key":"kraft_kg","label":"Holding force","kind":"number","unit":"kg"}]',
  summary = '["form","durchmesser_mm","hoehe_mm","guete"]'
WHERE name = 'Magnete';

UPDATE categories SET name = 'Shaft collars', unit = 'pcs',
  fields = '[{"key":"innendurchmesser_mm","label":"Inner diameter","kind":"number","unit":"mm"},{"key":"aussendurchmesser_mm","label":"Outer diameter","kind":"number","unit":"mm"},{"key":"breite_mm","label":"Width","kind":"number","unit":"mm"},{"key":"befestigung","label":"Fastening","kind":"text"},{"key":"material","label":"Material","kind":"select","options":["Stainless A2","Stainless A4","Zinc-plated steel","Black steel 12.9","Brass","Nylon"]}]',
  summary = '["innendurchmesser_mm","breite_mm","material"]'
WHERE name = 'Stellringe';

UPDATE categories SET name = 'Lead screws', unit = 'pcs',
  fields = '[{"key":"gewinde","label":"Thread","kind":"text"},{"key":"durchmesser_mm","label":"Diameter","kind":"number","unit":"mm"},{"key":"steigung_mm","label":"Pitch","kind":"number","unit":"mm"},{"key":"laenge_mm","label":"Length","kind":"number","unit":"mm"},{"key":"material","label":"Material","kind":"select","options":["Stainless A2","Stainless A4","Zinc-plated steel","Black steel 12.9","Brass","Nylon"]},{"key":"mutter","label":"Nut","kind":"text"}]',
  summary = '["gewinde","laenge_mm","material"]'
WHERE name = 'Spindeln';

UPDATE categories SET name = 'Bearings', unit = 'pcs',
  fields = '[{"key":"bezeichnung","label":"Designation","kind":"text"},{"key":"innendurchmesser_mm","label":"Inner diameter","kind":"number","unit":"mm"},{"key":"aussendurchmesser_mm","label":"Outer diameter","kind":"number","unit":"mm"},{"key":"breite_mm","label":"Width","kind":"number","unit":"mm"}]',
  summary = '["bezeichnung","innendurchmesser_mm","aussendurchmesser_mm","breite_mm"]'
WHERE name = 'Lager';

UPDATE categories SET fields = '[{"key":"material","label":"Material","kind":"select","options":["PLA","PLA Matte","PETG","PETG Matte","TPU","ABS","ASA","PA","PC"]},{"key":"zusatz","label":"Variant","kind":"text"},{"key":"hersteller","label":"Manufacturer","kind":"text"},{"key":"farbe_name","label":"Colour","kind":"text"},{"key":"farbe_hex","label":"Colour value","kind":"color"},{"key":"durchmesser_mm","label":"Diameter","kind":"number","unit":"mm","default":1.75},{"key":"temp_duese","label":"Nozzle temperature","kind":"range","unit":"°C"},{"key":"temp_bett","label":"Bed temperature","kind":"range","unit":"°C"}]'
WHERE name = 'Filament';

UPDATE categories SET unit = 'pcs',
  fields = '[{"key":"hersteller","label":"Manufacturer","kind":"text"},{"key":"modell","label":"Model","kind":"text"},{"key":"groesse","label":"Size","kind":"text"},{"key":"zustand","label":"Condition","kind":"select","options":["New","Good","Used","Faulty"]},{"key":"seriennummer","label":"Serial number","kind":"text"}]',
  summary = '["hersteller","modell","groesse","zustand"]'
WHERE name = 'Werkzeug';

UPDATE categories SET name = 'Hand tools', unit = 'pcs',
  fields = '[{"key":"art","label":"Type","kind":"select","options":["Wrench","Screwdriver","Pliers","Hex / Torx","Knife / Scissors","Hammer","File / Saw"]},{"key":"groesse","label":"Size / width","kind":"text"},{"key":"antrieb","label":"Drive","kind":"select","options":["Hex","Hex socket","Torx","Phillips","Slotted","1/4\"","3/8\"","1/2\""]},{"key":"hersteller","label":"Manufacturer","kind":"text"},{"key":"zustand","label":"Condition","kind":"select","options":["New","Good","Used","Faulty"]}]',
  summary = '["art","groesse","hersteller","zustand"]'
WHERE name = 'Handwerkzeug';

UPDATE categories SET name = 'Measuring tools', unit = 'pcs',
  fields = '[{"key":"art","label":"Type","kind":"select","options":["Multimeter","Caliper","Micrometer","Oscilloscope","Thermometer","Scale","Tape / Ruler","Spirit level"]},{"key":"hersteller","label":"Manufacturer","kind":"text"},{"key":"modell","label":"Model","kind":"text"},{"key":"messbereich","label":"Range","kind":"text"},{"key":"genauigkeit","label":"Accuracy","kind":"text"},{"key":"stromversorgung","label":"Power supply","kind":"select","options":["None","Battery","Rechargeable","USB","Mains"]},{"key":"zustand","label":"Condition","kind":"select","options":["New","Good","Used","Faulty"]}]',
  summary = '["art","hersteller","modell","messbereich"]'
WHERE name = 'Messwerkzeug';

UPDATE categories SET name = 'Power tools', unit = 'pcs',
  fields = '[{"key":"art","label":"Type","kind":"select","options":["Cordless drill","Drill","Soldering iron / station","Hot air","Rotary tool","Sander","Saw","Glue gun"]},{"key":"hersteller","label":"Manufacturer","kind":"text"},{"key":"modell","label":"Model","kind":"text"},{"key":"stromversorgung","label":"Power supply","kind":"select","options":["230 V mains","12 V battery","18 V battery","USB-C","Gas"]},{"key":"leistung_w","label":"Power","kind":"number","unit":"W"},{"key":"zustand","label":"Condition","kind":"select","options":["New","Good","Used","Faulty"]}]',
  summary = '["art","hersteller","modell","stromversorgung"]'
WHERE name = 'Elektrowerkzeug';

INSERT INTO items (id, item_type, name, category, location_id, quantity, min_quantity, unit, notes, attributes) VALUES
  (1, 'part', 'Socket head screw M3×10', 'Screws', 2, 180, 50, 'pcs', NULL,
   '{"gewinde":"M3","laenge_mm":10,"kopfform":"Socket head","antrieb":"Hex socket","norm":"ISO 4762","material":"Stainless A2"}'),
  (2, 'part', 'Heat-set insert M3', 'Heat-set inserts', 2, 35, 50, 'pcs', 'Install with a soldering tip at 220 °C',
   '{"gewinde":"M3","laenge_mm":5.7,"aussendurchmesser_mm":4.6,"material":"Brass"}'),
  (3, 'part', 'Neodymium disc magnet 6×3 mm', 'Magnets', 2, 40, 10, 'pcs', NULL,
   '{"form":"Disc","durchmesser_mm":6,"hoehe_mm":3,"guete":"N52","kraft_kg":1.0}'),
  (4, 'part', 'Shaft collar 8 mm', 'Shaft collars', 1, 6, 4, 'pcs', NULL,
   '{"innendurchmesser_mm":8,"aussendurchmesser_mm":16,"breite_mm":8,"befestigung":"M4 set screw","material":"Zinc-plated steel"}'),
  (5, 'part', 'Lead screw TR8×8, 300 mm', 'Lead screws', 1, 2, NULL, 'pcs', NULL,
   '{"gewinde":"TR8x8","durchmesser_mm":8,"steigung_mm":8,"laenge_mm":300,"material":"Stainless steel","mutter":"Brass flange nut"}'),
  (6, 'part', 'Ball bearing 608ZZ', 'Bearings', 1, 12, 4, 'pcs', NULL,
   '{"bezeichnung":"608ZZ","innendurchmesser_mm":8,"aussendurchmesser_mm":22,"breite_mm":7}'),
  (7, 'filament', 'PETG Black', 'Filament', 3, 930, 200, 'g', NULL,
   '{"material":"PETG","hersteller":"eSUN","farbe_name":"Black","farbe_hex":"#1A1A1A","durchmesser_mm":1.75,"nenngewicht_g":1000,"leergewicht_g":250,"bruttogewicht_g":1180,"temp_duese":"230–250","temp_bett":"70–80"}'),
  (8, 'filament', 'PLA Orange', 'Filament', 3, 165, 200, 'g', 'Almost empty – reorder',
   '{"material":"PLA","hersteller":"Polymaker","farbe_name":"Orange","farbe_hex":"#F57C00","durchmesser_mm":1.75,"nenngewicht_g":1000,"leergewicht_g":230,"bruttogewicht_g":395,"temp_duese":"200–220","temp_bett":"55–65"}');

UPDATE items SET price = CASE id WHEN 1 THEN 0.08 WHEN 6 THEN 0.45 WHEN 7 THEN 22.99 WHEN 8 THEN 24.99 END
WHERE id IN (1, 6, 7, 8);
