-- Beispieldaten für die lokale Entwicklung und die API-Tests (feste IDs). Nicht für Produktion.
-- Anmeldung: Admin / 1234 (Admin), Max / 1111, Lea / 2222, Tom / 3333 (deaktiviert).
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
   '[{"url":"https://www.thingiverse.com/thing:200000","label":null}]', 5, 'PLA', 'egal', NULL, NULL, NULL, NULL, 3,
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
