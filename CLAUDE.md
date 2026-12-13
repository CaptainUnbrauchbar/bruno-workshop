# Druckwarteschlange (PWA)

Mobile-first Web-App (UI komplett Deutsch) für Druckaufträge an einen 3D-Drucker und einen normalen
(Papier-)Drucker. Freunde melden sich mit Name + PIN an, reichen Aufträge ein (Beschreibung, optional Links,
STL/3MF/OBJ/STEP mit 3D-Vorschau, Fotos, PDFs, Filament aus der Inventar-App) und sehen ihren Platz in der
Warteschlange. Je Auftrag ein Verlauf mit Nachrichten, Push-Benachrichtigungen, API-Tokens für Skripte/Agenten.
Der Admin legt Zugänge an und verwaltet alle Aufträge. Ein Cloudflare Worker liefert API + SPA, Daten in D1
(SQLite), Dateien in R2.

Aufgebaut nach dem Schema der Inventar-App im Nachbarordner `../inventory-app` (gleicher Stack, gleiches Design,
gleiche Konventionen). Wenn dort etwas verbessert wird, lohnt oft ein Blick, ob es hier auch passt.
Für andere ist sie als Git-Submodul `inventory-app/` eingebunden. In dieser Arbeitskopie bleibt der Ordner bewusst
leer (`submodule.inventory-app.update = none` in `.git/config`, nicht klonen); gearbeitet wird im Nachbarordner.
`npm run inventory:update` setzt den Submodul-Stand ohne Klon auf den neuesten Commit von deren `main` (danach
committen) – sinnvoll, nachdem dort etwas gepusht wurde, das diese App braucht.

> **Status (2026-12-13):** v1.0.0 (intern „Version 2“) live auf Cloudflare (Verlauf, Web Push, 3D-Vorschau, Filament mit
> Inventar-Anbindung und Spulenfotos, Aufbewahrungsfrist + Backups, API-Tokens, gehärtete Login-Sperre,
> nachrangige API-Aufträge, Materialauswahl nach Vorrat). Vorbereitet für ein öffentliches Repo: MIT-Lizenz,
> README mit Screenshots und KI-Hinweis, Akzentfarbe in `app.config.ts`, Inventar-App als Submodul. Öffentliches
> GitHub-Repo mit CI, Release-Workflow und Dependabot. Push-Empfang auf echten Geräten ist noch ungetestet.

## Arbeitsweise

- **main ist geschützt** (Ruleset „main push protected“, wie im Inventar): nur per Pull Request (0 Freigaben
  nötig), Pflicht-Checks `check (Node 24)` und `check (Node lts/*)` aus der CI, kein Force-Push, kein Löschen;
  Repository-Admins dürfen umgehen. `.github/CODEOWNERS` fragt den Maintainer nur als Reviewer an. Änderungen
  deshalb auf einem Branch committen; Push, Pull Request und Merge nur nach Rückfrage. Deployt wird erst, was auf
  main ist (Release-Tag), nicht aus Branches.
- **Releases:** Jeder gepushte Tag `v*` deployt über `.github/workflows/release.yml` (Version in `package.json` muss
  zum Tag passen, prüft, spielt D1-Migrationen ein, deployt, legt dann das GitHub-Release mit der Tag-Nachricht an).
  Ablauf: `npm version X.Y.Z --no-git-tag-version`, committen, `git tag -a vX.Y.Z -m "…"`. Pushen nur nach
  Rückfrage; Migrationen, die Daten löschen, vor dem Tag mit dem Nutzer klären. Secrets bei GitHub:
  `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (docs/DEPLOY.md). Im Repo aktiv: Dependabot (Warnungen,
  Sicherheits-Updates, wöchentliche Updates ohne Major des Vite-Plugins), Secret Scanning mit Push-Schutz, CodeQL.

- Mit dem Nutzer Deutsch sprechen.
- Entwicklungsrechner: Windows 11. npm-Skripte müssen plattformübergreifend sein: Node-Skripte in
  `scripts/` statt `rm -rf` und keine Bash-Syntax in `package.json`.
- Vor dem Abschluss einer Änderung: `npm run typecheck`, `npm run test`, bei UI-Änderungen im Browser prüfen.

## Architektur

- **Ein Worker, eine Origin.** Hono-API unter `/api/*`; die React-SPA wird als Workers Static Assets
  ausgeliefert (`not_found_handling: single-page-application`, `run_worker_first: ["/api/*"]`). Kein CORS.
  (Cloudflare empfiehlt Workers + Static Assets statt Pages Functions; Deploy per `wrangler deploy`.)
- **Lokale Entwicklung:** `@cloudflare/vite-plugin`. `npm run dev` startet Vite (HMR) und den Worker in
  workerd mit lokaler D1 und lokalem R2 (Zustand in `.wrangler/state`). Einzige Konfig: `wrangler.jsonc`.
  Das Plugin ist auf `~1.72` festgelegt (2.x liest nur noch `cloudflare.config.ts`); deshalb darf
  `compatibility_date` nicht neuer sein als dessen workerd (aktuell `2026-12-01`).
- **Env-Typen:** `worker-configuration.d.ts` wird mit `npm run cf-typegen` erzeugt (nach jeder Änderung an
  `wrangler.jsonc`, und erst wenn `src/worker/index.ts` existiert, sonst fehlt `mainModule`). Keine
  Pflicht-Secrets: Nutzer und PIN-Hashes stehen in D1, VAPID-Schlüssel erzeugt die App selbst (`app_settings`).
  Optional und deshalb in `src/worker/env.ts` von Hand typisiert: Secret `INVENTORY_API_TOKEN`, Service Binding
  `INVENTORY` (steht in `wrangler.jsonc`, gilt im Typ trotzdem als optional; die API-Tests lassen ihn weg).
  Variable `INVENTORY_URL` (leer = aus) steht in `wrangler.jsonc`, lokal per `.dev.vars`.
- **Schichten im Worker:** `routes/` (HTTP, Validierung mit zod) → `services/` (Logik + SQL) → D1/R2.
  Services importieren nichts aus Hono, damit sie für einen späteren MCP-Server wiederverwendbar sind.
- **Geteilter Code:** `src/shared/` (zod-Schemas, Drucker/Status/Rechte/Datei-Regeln/Aufbewahrung in `jobs.ts`,
  Materialkatalog und Kostenschätzung in `filaments.ts`, Formatierung). Darf weder DOM- noch Workers-APIs nutzen.
  Rechte (`canViewJob`, `canEditJob`, `canDeleteJob`, `canCommentJob`) gelten in Client und Worker gleich.
- **Frontend:** React + React Router (Library-Modus) + TanStack Query + Tailwind 4 + lucide-react. Listen:
  `['jobs','mine']` (`GET /api/jobs`) und `['jobs','all']` (`GET /api/admin/jobs`, nur Admin), beide alle 30 s
  aufgefrischt. Ein Auftrag `['job', id]` startet mit dem Stand aus einer Liste. Nach jeder Änderung werden beide
  Listen neu geladen (Plätze verschieben sich). Filter der Admin-Liste stehen in der URL. Verlauf `['events', id]`
  (30 s). Formular, „Mehr“ und Nutzer sind eigene Chunks (`React.lazy`), three.js ebenso (nur beim Öffnen der
  3D-Vorschau bzw. bei 3MF-Upload).
- **Einstellungen der Instanz:** `app.config.ts` (im Repo, neutrale Standardwerte: `appName`, `shortName`,
  `queueTitle`, `accentColor`), überschrieben von `app.config.local.json` (nicht im Repo; lokal stehen dort die
  persönlichen Namen des Maintainers) und der Umgebungsvariablen `APP_CONFIG_JSON` (GitHub-Variable im
  Release-Workflow). Geladen von `scripts/load-app-config.ts`, geprüft in `scripts/app-config.ts` (ohne Node-APIs,
  getestet). Keine persönlichen Namen ins Repo schreiben. Das Vite-Plugin `app-config` setzt den Seitentitel in
  index.html und die Akzentstufen als `--accent-50 … 950` per `<style>`; `@theme inline` in index.css macht daraus
  die Tailwind-Farbe `accent`. Die Namen kommen per `define` als `__APP_CONFIG__` in den Client
  (`client/lib/appConfig.ts`: `APP_NAME`, `QUEUE_TITLE`), auch ins Manifest. `npm run pwa-assets` färbt vorher
  `public/icon.svg` (`scripts/icons.ts`) und nimmt die Farbe auch als Icon-Hintergrund.
- **Auth:** Login mit Name + PIN (`POST /api/auth/login`). PIN-Hash PBKDF2-SHA256, 10 000 Iterationen
  (`src/worker/lib/pin.ts`, bewusst moderat wegen 10 ms CPU im Gratis-Tarif). Session = Zufallstoken im Cookie
  `pq_session` (180 Tage, HttpOnly, Secure, SameSite=Lax, gleitend verlängert); in D1 steht nur dessen SHA-256.
  Logout, Deaktivieren und Rollenwechsel löschen Sessions; der eigene PIN-Wechsel beendet alle Sessions und gibt
  dem Gerät eine neue (`POST /api/auth/pin`, 204 + neues Cookie). Middleware `requireAuth` für `/api/*` außer
  `/api/auth/login|logout|me`: erst `Authorization: Bearer pq_…` (API-Token, ohne CSRF), sonst Cookie mit
  CSRF-Prüfung (Hono `csrf()`); `requireAdmin` für `/api/admin/*`, `requireSession` (kein Token) für
  `/api/tokens*` und `/api/auth/pin`. Bei 401 leitet der Client auf `/login?next=…` um. Bewusst PIN statt Passwort
  (einfach für Freunde); die Inventar-App nutzt ein gemeinsames Passwort mit HMAC-Cookies und `SESSION_SECRET` –
  das braucht es hier nicht, weil Sessions Zufallstokens in D1 sind.
- **Login-Sperre** (`services/loginAttempts.ts`, Härtung aus der Inventar-App übernommen): feste Fenster in
  `login_attempts` – `name:` 5 in 15 min, `day:` 20 je Name in 24 h (PINs sind kurz), `ip:` 10 in 15 min
  (IPv6 je /64, `loginRateKey`), `*` 30 über alle in 15 min. Der Versuch wird vor der PIN-Prüfung atomar
  reserviert (`reserveLoginAttempt`) und bei Erfolg zurückgegeben (`releaseLoginAttempt`). Gilt für Login und
  PIN-Wechsel (falsche aktuelle PIN → 400 mit `details`, dann 429). Unbekannte Namen zählen gleich und kosten
  dieselbe Rechenzeit. Neue PIN vom Admin bzw. `user:create` hebt die Sperre des Namens auf.
- **API-Tokens:** `pq_` + 43 Zeichen base64url, in `api_tokens` nur SHA-256 + Präfix; handeln mit den Rechten der
  Person, gelten nur für aktive Zugänge; `last_used_at` höchstens stündlich. Höchstens 10 je Person. Damit
  eingereichte Aufträge sind nachrangig (siehe Warteschlange).
- **Erster Admin:** `npm run user:create -- --name "…" --admin [--remote]` (`scripts/create-user.ts`, läuft direkt
  mit Node per Type Stripping und nutzt `src/worker/lib/pin.ts`). Gibt es den Namen schon, setzt es PIN und Rolle
  neu und hebt eine Login-Sperre auf (Notfall-Zugang). Alle weiteren Zugänge legt der Admin in der App an.
- **Warteschlange:** Je Drucker eine eigene Schlange. Reihenfolge über `jobs.queue_pos` (REAL); der Platz
  (`queue_position`) wird per `ROW_NUMBER() OVER (PARTITION BY printer ORDER BY queue_pos, id)` über die wartenden
  Aufträge berechnet. Verschieben nummeriert die Schlange neu. **Nachrangige API-Aufträge:** Mit API-Token
  eingereichte Aufträge (`via_api`, gesetzt in `POST /api/jobs` über `authMethod === 'token'`) kommen ans Ende;
  App-Aufträge reihen sich hinter den letzten wartenden App-Auftrag ein (die dahinter rücken per `queue_pos + 1`
  im selben Batch), ohne wartenden App-Auftrag an die Spitze (`queueSlot` in `services/jobs.ts`). Gilt auch für
  Druckerwechsel und Zurück auf „wartet“ (außer aus dem Druck: an die Spitze). Manuelles Verschieben ist frei.
- **Dateien:** `PUT /api/jobs/:id/files?kind=model|image|document&name=…` mit rohem Body und `Content-Length`.
  Modelle (≤ 50 MB) werden direkt nach R2 gestreamt, Fotos (≤ 1 MB) und PDFs (≤ 25 MB) gelesen und am Dateikopf
  geprüft. Der Content-Type kommt aus der Endung, nicht vom Browser. Fotos verkleinert der Browser vorher auf
  max. 1600 px (WebP, Fallback JPEG). Ausgeliefert nur über den Worker (`/api/files/:id/:name`), Fotos inline,
  alles andere als Download, mit `nosniff`. R2-Key `jobs/{jobId}/{uuid}.{ext}`. Der Client lädt per
  XMLHttpRequest hoch (Fortschrittsanzeige). Bei STL/OBJ rechnet `client/lib/model.ts` Volumen und Maße aus (3MF
  über three.js), die als Query (`volume_cm3`, `size_x|y|z`) mitgehen.
- **Aufbewahrung:** Täglicher Cron `30 3 * * *` (`scheduled` in `src/worker/index.ts` → `services/maintenance.ts`):
  Dateien abgeholter/abgelehnter Aufträge nach 90 Tagen (`FILE_RETENTION_DAYS`) aus R2 löschen und
  `job_files.deleted_at` setzen – Auftrag, Verlauf und Dateizeile bleiben im Archiv. Admin: „Dateien jetzt löschen“
  je Auftrag, Speicherübersicht. Sonntags zusätzlich JSON-Backup nach R2 `backups/` (neueste 5).
- **Verlauf:** `job_events` (Nachrichten und Statuswechsel, optional mit Begründung) ersetzt die frühere
  Admin-Notiz; `job_reads` hält den Lesestand je Person. `unread_count` zählt Einträge mit Text von anderen.
- **Web Push** (`lib/webpush.ts`, ohne Bibliothek): VAPID-JWT (ES256) + RFC 8291 (aes128gcm) mit WebCrypto, per
  Testvektor geprüft. Benachrichtigt per `waitUntil`: neuer Auftrag → Admins, Statuswechsel → Besitzer, Nachricht
  → Gegenseite. 404/410 vom Push-Dienst löscht das Abo. Service-Worker-Teil: `public/push-sw.js` (per
  `workbox.importScripts`). Dev-Modus hat keinen Service Worker → Push nur mit `npm run build && npm run preview`.
- **Filament / Inventar:** `services/inventory.ts` liest `GET /api/items?type=filament` der Inventar-App
  (60 s Cache je Isolate) und zieht beim Fertigmelden über `POST /api/items/:id/adjust` ab (einmal je Auftrag,
  `filament_deducted`). Preis je kg aus Spulenpreis und `nenngewicht_g`, sonst typischer Preis aus `filaments.ts`.
  Auftragsformular: Dateien direkt unter der Anzahl, darunter die Filamentauswahl (sie schätzt aus den Modellen).
  `FilamentSelector`: Material-Chips „Keine Ahnung“ (speichert genau diesen Text: Der Admin wählt), dann mit
  Inventar-App je vorrätigem Materialwert ein Chip (`stockMaterials`: „PETG“ und „PETG Matte“ getrennt, Katalog-
  reihenfolge, Grundmaterial vor Varianten, danach Unbekannte; Beschreibung, Dichte und Ersatzpreis vom
  Grundmaterial per `findMaterial`, dazu vorn die Vorteile des Zusatzes per `variantPros`, z. B. „Matte Farbe,
  glänzt nicht“), ohne Inventar nur die Grundauswahl (`basic`); „Egal“, „Anderes“ und zuletzt
  „Vorhandene Filamentrolle wählen“. Nur dieser Chip zeigt die Auswahlliste aller Spulen; eine gewählte Spule setzt
  Material, Farbe und Farbwert, blendet die Farbe aus und zeigt ihr Foto. Farb-Chips = vorrätige Farben genau des
  gewählten Materials (`stockColors`, mit Farbtupfer) + „egal“, ohne Inventar `COLOR_SUGGESTIONS`. Materialnamen
  kommen unverändert aus dem Inventar (nur Leerraum bereinigt), verglichen über `materialKey`. Ein nicht mehr
  vorrätiges Material eines bestehenden Auftrags erscheint als „Anderes“.
  Schätzung mit Katalogdichte, sonst `DEFAULT_DENSITY`; Gramm brauchen keinen Preis.
  Materialkatalog (`MATERIALS`): Grundauswahl PLA, PETG, TPU, ASA, ABS, PC, PA plus eigenständige Materialien
  (PLA-CF, PETG-CF, PCTG, ASA-CF, PC-ABS, PA-CF mit Aliassen wie PAHT-CF, PPA-CF). `findMaterial` vergleicht über
  `materialKey` („PC ABS“ = „PC-ABS“): genauer Name/Alias oder Variante, d. h. Katalogname als Anfang und danach
  kein Buchstabe („PETG Matte“ → PETG, aber „PCTG“ ≠ PC). Neue eigenständige Materialien in den Katalog aufnehmen,
  sonst landen sie als Variante beim Grundmaterial, mit dem ihr Name beginnt.
  Spulenfotos: Die Inventar-App gibt `/api/images/:key` nur mit Token heraus, deshalb reicht
  `GET /api/filaments/:id/image/:name` sie durch (nur Spulen aus der Liste; `name` = Dateiname des Keys, wechselt
  mit jedem Foto → `immutable`). Der Key bleibt im Worker (`InventorySpool.image_key`), nach außen nur `image_url`.
  Zwischen zwei workers.dev-Workern desselben Kontos geht `fetch` nicht (1042) → Service Binding `INVENTORY`
  auf `inventory-app`. Lokal läuft die Inventar-App auf 5173, diese App auf 5174; `localhost`-Adressen gehen
  direkt per `fetch`, nicht über den Binding (lokal gibt es den Inventar-Worker dort nicht).
- **PWA:** `vite-plugin-pwa` wie im Inventar. `GET /api/jobs|admin/jobs` NetworkFirst, Fotos CacheFirst (nur
  `.webp/.jpg`, keine STL; dazu Spulenfotos). three.js wird nicht vorab gecacht (`globIgnores`), sondern beim ersten Öffnen.
  Schreiben braucht Netz. Abmelden meldet das Gerät vom Push ab und leert die `api-*`-Caches.

## Ordnerstruktur

```
README.md               Überblick für GitHub (Screenshots, Funktionen, lokal starten, Anpassen, KI-Hinweis, Lizenz)
LICENSE                 MIT
app.config.ts           Einstellungen der Instanz: Namen, Akzentfarbe (README „Anpassen“); eigene Werte in
                        app.config.local.json (ignoriert)
.gitmodules             Submodul inventory-app/ (hier lokal leer, siehe oben)
.github/                workflows/ci.yml (format:check, typecheck, test, build mit Node 24 und LTS bei Push auf
                        main und PRs), workflows/release.yml (Tag v* → Deploy + GitHub-Release), dependabot.yml,
                        CODEOWNERS (alles @CaptainUnbrauchbar)
.vscode/settings.json   Nur Explorer-Gruppierung (File Nesting) der Konfigurationsdateien
wrangler.jsonc          Worker-, D1-, R2-, Assets-Konfiguration
worker-configuration.d.ts  Erzeugt von `npm run cf-typegen`
vite.config.ts          React, Tailwind, PWA, Cloudflare-Plugin
vitest.config.ts        Projekte `unit` (Node) und `api` (workerd über @cloudflare/vitest-plugin)
migrations/             D1-Migrationen 0001_init, 0002_activity_push_tokens_filament, 0003_api_queue
                        (nie nachträglich ändern)
db/seed.sql             Beispieldaten lokal/Tests: 4 Nutzer, 8 Aufträge, 7 Verlaufseinträge, feste IDs
                        (PINs im Kopf der Datei)
.dev.vars.example       Lokale Variablen (INVENTORY_URL, INVENTORY_API_TOKEN) – nach .dev.vars kopieren
scripts/                db-reset.mjs, create-user.ts, app-config.ts + load-app-config.ts (Einstellungen),
                        accent.ts (Akzentpalette, nur Build), icons.ts,
                        inventory-submodule.mjs
docs/                   DEPLOY.md (Cloudflare, Handy, Updates), API.md, AGENT.md (Anleitung zum Weitergeben an
                        KI-Agenten mit API-Token; bei API-Änderungen mitpflegen), screenshots/ (README-Bilder,
                        Handy 390 × 844 in doppelter Auflösung, Seed-Daten)
public/                 icon.svg, PWA-Icons (`npm run pwa-assets`), push-sw.js (Push im Service Worker)
src/shared/             schemas.ts, jobs.ts, filaments.ts, format.ts
src/worker/             index.ts, env.ts, lib/ (auth, session, pin, errors, openapi, webpush, background),
                        routes/ (auth, jobs, files, admin, push, tokens, filaments), services/ (users, sessions,
                        loginAttempts, jobs, events, files, push, inventory, apiTokens, maintenance, common)
src/client/             main.tsx, App.tsx (Routen), index.css, api/ (client, queries), lib/ (DOM-freie Logik:
                        jobs, jobForm, filament, model; dazu three (lazy), push, image, theme, toast, online, cn),
                        components/, pages/
test/unit/              Unit-Tests für src/shared/, pin/session, scripts/accent.ts + app-config.ts und (in client/)
                        die DOM-freie Client-Logik
test/api/               API-Tests; setup.ts setzt vor jedem Test die DB auf den Seed-Stand zurück
```

## Datenmodell (D1)

- `users(id, name UNIQUE NOCASE, pin_hash, role 'admin'|'user', active, created_at, updated_at, last_login_at)`
- `sessions(token_hash PK, user_id → users, created_at, renewed_at, expires_at)`
- `login_attempts(key PK, failures, window_start)` – Schlüssel `name:`, `day:`, `ip:` (Adresse bzw. IPv6-/64) und `*`.
- `jobs(id, user_id → users, printer '3d'|'paper', status, title, description, links JSON, quantity, material,
  color, color_hex, spool_id, filament_used_g, filament_cost_eur, filament_deducted, paper_size,
  color_mode 'bw'|'color', duplex, needed_by, queue_pos, via_api, created_at, updated_at, status_changed_at, started_at,
  finished_at)`. Felder des jeweils anderen Druckers setzt der Service auf NULL. `spool_id` = Teile-ID in der
  Inventar-App.
- `job_files(id, job_id → jobs, kind 'model'|'image'|'document', r2_key UNIQUE, filename, content_type, size,
  volume_cm3, size_x_mm, size_y_mm, size_z_mm, deleted_at, created_at)` – `deleted_at` = Datei aus R2 gelöscht.
- `job_events(id, job_id → jobs CASCADE, user_id → users SET NULL, kind 'comment'|'status', status, body,
  created_at)`, `job_reads(job_id, user_id, last_event_id)`.
- `push_subscriptions(id, user_id, endpoint UNIQUE, p256dh, auth, created_at, last_success_at)`,
  `api_tokens(id, user_id, name, token_hash UNIQUE, prefix, created_at, last_used_at)`, `app_settings(key, value)`.
- Status: `queued` (Wartet) → `printing` (Wird gedruckt) → `done` (Abholbereit) → `picked_up` (Abgeholt), oder
  `rejected` (Abgelehnt, Begründung als Text am Statuswechsel im Verlauf).
- Rechte: Besitzer ändern Inhalt/Dateien und ziehen zurück nur bei `queued`; danach bleibt der Auftrag dauerhaft
  im Archiv. Nachrichten schreiben Besitzer und Admins in jedem Status. Admins dürfen alles (auch endgültig
  löschen). Fremde Aufträge/Dateien sind für Nicht-Admins 404.
- IDs `INTEGER PRIMARY KEY AUTOINCREMENT`, Zeitstempel ISO-8601 UTC als TEXT, `needed_by` als `JJJJ-MM-TT`.

## API (Kurzreferenz, Details in docs/API.md und `GET /api/openapi.json`)

- JSON in snake_case. Fehler: `{ "error": { "code", "message", "details"? } }`, Services werfen `AppError`.
- Listen: `{ "jobs": [...], "queues": { "3d": { waiting, printing }, "paper": {...} } }`, `{ "users": [...] }`.

```
POST   /api/auth/login { name, pin }    POST /api/auth/logout    GET /api/auth/me    POST /api/auth/pin
GET    /api/jobs                        POST /api/jobs            GET/PATCH/DELETE /api/jobs/:id
PUT    /api/jobs/:id/files?kind=&name=  DELETE /api/jobs/:id/files/:fileId    GET /api/files/:fileId/:name
GET    /api/jobs/:id/events             POST /api/jobs/:id/comments { body }   DELETE /api/jobs/:id/comments/:eventId
POST   /api/jobs/:id/read { last_event_id }        GET /api/filaments   GET /api/filaments/:id/image/:name
GET    /api/push/key   POST/DELETE /api/push/subscriptions   POST /api/push/test
GET    /api/tokens     POST /api/tokens { name }   DELETE /api/tokens/:id
GET    /api/admin/jobs?status=&printer=&user_id=
PATCH  /api/admin/jobs/:id { status?, comment?, filament?: { spool_id, grams, deduct } }
POST   /api/admin/jobs/:id/move { direction: top|up|down|bottom }   DELETE /api/admin/jobs/:id/files
GET    /api/admin/users   POST /api/admin/users   PATCH/DELETE /api/admin/users/:id
GET    /api/admin/storage   POST /api/admin/storage/purge   GET /api/admin/export
GET    /api/admin/backups   POST /api/admin/backups   GET /api/admin/backups/:name
```

## Konventionen

- TypeScript strict, kein `any`. zod-Schemas in `src/shared/schemas.ts` sind die einzige Quelle für
  Validierung, Typen und OpenAPI. Der Client importiert daraus **nur Typen** (`import type`), damit zod nicht im
  Bundle landet; Konstanten, die der Client braucht, gehören nach `src/shared/jobs.ts`.
- Bezeichner, Dateinamen, DB-Spalten: Englisch. UI-Texte: Deutsch, Du-Form. Kommentare: Deutsch, sparsam.
- App-Namen nie fest in den Code schreiben, sondern `APP_NAME`/`QUEUE_TITLE` (Seitentitel: `` `Mehr · ${APP_NAME}` ``).
- Daten in der UI als TT-MM-JJJJ („20-12-2026“, mit Wochentag „So., 20-12-2026“, mit Uhrzeit
  „20-12-2026, 15:03“) – nur über `formatDate`/`formatShortDate`/`formatDateTime` aus `shared/format.ts`, nie
  `toLocaleDateString`. API und DB bleiben bei ISO (`JJJJ-MM-TT`).
- SQL nur in `src/worker/services/`, immer mit `.bind()`, nie per String-Verkettung.
- Schemaänderungen nur als neue Datei in `migrations/`.
- UI mobile-first, Touch-Ziele ≥ 48 px, Card-Layout. Keine `window.confirm/alert`, sondern `BottomSheet` und
  `ConfirmDialog`. Fokus im Dialog per `data-autofocus`.
- Dark Mode über Tailwind-Variante `dark:` (System/Hell/Dunkel).
- Akzentfarbe nur als `accent-*`, nie `amber-*` direkt; `amber` steht nur für Warnhinweise (Wunschtermin bald,
  Rolle nicht mehr vorrätig, Druckerwechsel). Hauptaktion `btn-primary`, Schnellaktionen dezent mit `btn-tonal`.
- Keine Secrets im Repo (`.dev.vars` ist ignoriert; einziges optionales Secret: `INVENTORY_API_TOKEN`).
- API-Tests rufen den Worker direkt mit `createExecutionContext` auf und warten auf `waitUntil`; ausgehende
  Anfragen (Inventar, Push-Dienste) fangen sie mit `stubOutbound` ab (test/api/helpers.ts).

## Befehle

```
npm run dev          Vite + Worker lokal auf http://localhost:5174 (wendet vorher ausstehende Migrationen an)
npm run db:reset     Lokale DB und Dateien löschen, migrieren, seeden (Dev-Server vorher beenden)
npm run user:create  Nutzer/Admin direkt in D1 anlegen oder PIN zurücksetzen (--name, --admin, --remote)
npm run typecheck    tsc -b für Shared, Client, Worker, Node-Konfig und Tests
npm run test         Vitest: Unit-Tests (Node) + API-Tests (workerd, lokale D1/R2)
npm run build        Produktions-Build nach dist/ (inkl. Service Worker)
npm run preview      Build lokal wie in Produktion (mit Service Worker, z. B. für Push)
npm run deploy       Build + wrangler deploy (Ersteinrichtung: docs/DEPLOY.md)
npm run pwa-assets   App-Icons in der Akzentfarbe aus app.config.ts erzeugen (färbt public/icon.svg)
npm run inventory:update  Submodul inventory-app ohne Klon auf den neuesten Stand von deren main setzen
npm run cf-typegen   worker-configuration.d.ts aus wrangler.jsonc erzeugen
npm run format       Prettier (Markdown ist ausgenommen); `npm run format:check` prüft nur (CI)
```

Lokale Zugänge (Seed): Admin / 1234, Max / 1111, Lea / 2222, Tom / 3333 (deaktiviert).
