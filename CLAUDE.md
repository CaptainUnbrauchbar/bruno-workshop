# Werkstatt-Inventar (PWA)

Persönliche, mobile-first Inventar-App (UI Englisch und Deutsch, Standard Englisch) für Werkstatt-Kleinteile, Mechanik-Bauteile,
3D-Druck-Filamente und alles andere für DIY-Projekte. Single-User. Ein Cloudflare Worker liefert API + SPA,
Daten in D1 (SQLite), Bilder in R2.

> **Status:** Phase 1 (Fundament) und Phase 2 (Kern-UI) abgeschlossen am 2026-12-11. Phase 3 (Fotos, QR-Scanner,
> Etiketten, Login, PWA/Offline) ist umgesetzt, lokal abgenommen und deployt, ergänzt um verwaltbare Kategorien und
> Spulen-Leergewichte und wöchentliche Backups. Offen sind Handy-, Druck- und Installationstest ([docs/DEPLOY.md](docs/DEPLOY.md)).
> Gehärtete Anmeldung und Passwortwechsel in der App, Kosten je Teil/Spule, automatische Filament-Namen und
> API-Tokens in der App (2026-12-12) sind lokal abgenommen und deployt (2026-12-12, Migrationen 0005–0008 remote).
> `npm run deploy` spielt ausstehende Migrationen seitdem selbst ein. Seit 2026-12-13 öffentlich auf GitHub und
> **v1.0.0** per Release-Workflow deployt: README mit Screenshots und KI-Hinweis, MIT-Lizenz, CI, Release-Workflow,
> Dependabot, CODEOWNERS mit Ruleset auf main, Akzentfarbe in `app.config.ts`.
> Phase 4 (Mehrsprachigkeit, 2026-12-13) ist auf `feat/mehrsprachigkeit` umgesetzt und lokal abgenommen (PR #6, CI grün);
> Handytest offen. Diese Instanz bleibt per `app.config.local.json` deutsch.
> Abweichungen vom Plan: [docs/PLAN.md](docs/PLAN.md), Abschnitte „Abweichungen vom Plan“ (Phase 1: A1–A8,
> Phase 2: B1–B10, Phase 3: C1–C21, Phase 4: D1–D6).

## Arbeitsweise

- **main ist geschützt** (Ruleset „main branch protected“, wie in der Druckwarteschlange): nur per Pull Request mit
  Freigabe durch den Code Owner (`.github/CODEOWNERS`), kein Force-Push, kein Löschen. Änderungen deshalb auf einem
  Branch committen; Push und Pull Request nur nach Rückfrage. Deployt wird erst, was auf main ist (Release-Tag),
  nicht aus Branches.
- **Releases:** Jeder gepushte Tag `v*` deployt über `.github/workflows/release.yml` (Version in `package.json` muss
  zum Tag passen, prüft, spielt D1-Migrationen ein, deployt, legt dann das GitHub-Release mit der Tag-Nachricht an).
  Ablauf: `npm version X.Y.Z --no-git-tag-version`, committen, `git tag -a vX.Y.Z -m "…"`. Pushen nur nach
  Rückfrage; Migrationen, die Daten löschen, vor dem Tag mit dem Nutzer klären. Secrets bei GitHub:
  `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (docs/DEPLOY.md). Im Repo aktiv: Dependabot (Warnungen,
  Sicherheits-Updates, wöchentliche Updates ohne Major des Vite-Plugins), Secret Scanning mit Push-Schutz, CodeQL.
  Gleicher Aufbau wie in der Druckwarteschlange (`printing-queue-app`).
- Gebaut wird in Phasen (1 Fundament → 2 Kern-UI → 3 PWA & Extras). Aufgaben, Detailentscheidungen und
  Abnahmekriterien stehen in [docs/PLAN.md](docs/PLAN.md). **Vor jeder Phase das „Go“ des Nutzers abwarten.**
- Am Ende einer Phase:
  1. Abnahmekriterien wirklich ausführen.
  2. Status in `docs/PLAN.md` und hier aktualisieren.
  3. Dem Nutzer kurz berichten.
- Weicht die Umsetzung vom Plan ab (z. B. wegen Paketversionen), erst den Plan anpassen und die
  Abweichung nennen.
- Mit dem Nutzer Deutsch sprechen.
- Entwicklungsrechner: Windows 11. npm-Skripte müssen plattformübergreifend sein: Node-Skripte in
  `scripts/` statt `rm -rf` und keine Bash-Syntax in `package.json`.

## Architektur

- **Ein Worker, eine Origin.** Hono-API unter `/api/*`; die React-SPA wird als Workers Static Assets
  ausgeliefert (`not_found_handling: single-page-application`, `run_worker_first: ["/api/*"]`). Kein CORS.
- **Lokale Entwicklung:** `@cloudflare/vite-plugin`. `npm run dev` startet Vite (HMR) und den Worker in
  workerd mit lokaler D1 und lokalem R2 (Zustand in `.wrangler/state`). Einzige Konfig: `wrangler.jsonc`.
  Das Plugin ist auf `~1.72` festgelegt, weil 2.x nur noch `cloudflare.config.ts` liest. Deshalb darf
  `compatibility_date` nicht neuer sein als dessen workerd (aktuell `2026-12-01`).
- **Env-Typen:** `worker-configuration.d.ts` wird mit `npm run cf-typegen` erzeugt (nach jeder Änderung an
  `wrangler.jsonc`). `APP_PASSWORD` und `SESSION_SECRET` stehen in `secrets.required`, `AUTH_DISABLED` und
  `PUBLIC_BASE_URL` sind `vars` mit leerem Standard. Wichtig: Wrangler lädt aus `.dev.vars` nur Namen, die
  dort deklariert sind – neue lokale Variablen also erst in `wrangler.jsonc` eintragen. Das frühere Secret
  `API_TOKEN` ist nicht mehr deklariert und deshalb in `src/worker/env.ts` von Hand typisiert (optional).
- **Schichten im Worker:** `routes/` (HTTP, Validierung mit zod) → `services/` (Logik + SQL) → D1/R2.
  Services importieren nichts aus Hono, damit sie für einen späteren MCP-Server wiederverwendbar sind.
- **Geteilter Code:** `src/shared/` enthält zod-Schemas, Typen, Kategorie-Logik, Spulen-Leergewichte, die
  Filament-Logik (samt Namensregel) und die Preis-Logik.
  Darf weder DOM- noch Workers-APIs nutzen.
- **Frontend:** React + React Router (Library-Modus) + TanStack Query (Server-State, optimistische Updates)
  + Tailwind 4 + lucide-react. Die gecachte Gesamtliste (`['items']`) ist die einzige Quelle für Teile: Suche,
  Filter, Einzelteil, Anzahl je Kategorie und Ortsdetail werden daraus abgeleitet (sofort, auch offline). Die
  Kategorien selbst (Felder, Einheit, Chips) sind eine eigene Abfrage `['categories']`; Formular- und
  Anzeigelogik bekommt sie als `CategoryIndex` (`useCategoryIndex`). Mengen-Mutationen
  tragen `mutationKey: ['quantity']` und rechnen optimistisch mit `src/shared/filament.ts`/`stock.ts`.
  Das Suchfeld hat lokalen Zustand und führt die URL nach, weil Router-Navigationen als Transition laufen.
- **Bilder:** Werden im Browser auf max. 800 px Breite als WebP (< 100 KB) komprimiert, dann per
  `PUT /api/items/:id/image` nach R2 (`items/{id}/{uuid}.webp`). Ausgeliefert nur über den Worker.
- **Auth:** Middleware `requireAuth` (`src/worker/lib/auth.ts`) für `/api/*` außer Login, Logout und `/api/auth/me`.
  Login setzt Session-Cookie `inv_session` (HMAC-SHA256, Schlüssel per HKDF aus `SESSION_SECRET`, 180 Tage,
  HttpOnly, Secure, SameSite=Lax), gleitend verlängert: eigene Geräte bleiben angemeldet. Der Schlüssel darf nie
  wieder vom Passwort abhängen, sonst lassen sich Cookies durch Raten fälschen. Das Cookie trägt die Version des
  Passworts (`v`); die Middleware vergleicht sie je Anfrage mit D1, ein neues Passwort meldet andere Geräte ab.
  CSRF-Prüfung (Hono `csrf()`) nur für Cookie-Anfragen. Agenten/Skripte: `Authorization: Bearer inv_…`, ein
  API-Token aus der App (Tabelle `api_tokens`, nur SHA-256 gespeichert, `services/apiTokens.ts`); übergangsweise
  auch das Secret `API_TOKEN`, solange es gesetzt ist (Druckwarteschlange). `requireSession` sperrt
  `/api/tokens` und `POST /api/auth/password` für Tokens (403). `requireAuth` setzt `c.get('authMethod')`.
  `AUTH_DISABLED=true` nur lokal. Fehlt `APP_PASSWORD` oder `SESSION_SECRET` (mind. 32 Zeichen),
  antwortet die API mit 503 (fail closed). Bei 401 leitet der Client auf `/login?next=…` um.
- **Passwort:** Es gilt das in der App gesetzte (Mehr › Konto, `POST /api/auth/password`, Tabelle `app_password`),
  sonst `APP_PASSWORD`. Gespeichert als HMAC mit einem Schlüssel aus `SESSION_SECRET`; bewusst kein langsamer
  Hash (10 ms CPU im Gratis-Tarif). Ein neues `APP_PASSWORD` oder `SESSION_SECRET` verwirft die Zeile
  (`env_fingerprint`) – das ist der Rücksetzweg. Logik in `services/auth.ts`.
- **Login-Sperre:** 15-Minuten-Fenster in `login_attempts`: 5 Fehlversuche je Adresse (IPv6 je /64,
  `loginRateKey`) und 20 über alle Adressen (Zeile `*`). Der Versuch wird vor der Passwortprüfung atomar
  reserviert (`reserveLoginAttempt`) und bei Erfolg zurückgegeben. Gilt für Login und Passwortwechsel.
- **Einstellungen der Instanz:** `app.config.ts` (im Repo, neutrale Standardwerte: `language` (Pflicht, `en`),
  optional `appName`, `shortName`, `inventoryTitle`, dazu `accentColor`), überschrieben von `app.config.local.json` (nicht im Repo, für persönliche Werte) und der
  Umgebungsvariablen `APP_CONFIG_JSON` (GitHub-Variable im Release-Workflow). Geladen von
  `scripts/load-app-config.ts`, geprüft in `scripts/app-config.ts` (ohne Node-APIs, getestet). Keine persönlichen
  Namen ins Repo schreiben. Das Vite-Plugin `app-config` setzt den Seitentitel in index.html und die Akzentstufen als
  `--accent-50 … 950` per `<style>`; `@theme inline` in index.css macht daraus die Tailwind-Farbe `accent`. Sprache und
  eigene Namen kommen per `define` als `__APP_CONFIG__` in Client (`client/lib/appConfig.ts`: `APP_CONFIG`,
  `DEFAULT_LANGUAGE`) und Worker (`worker/lib/i18n.ts`); Manifest, `<html lang>`, Titel und Beschreibung nehmen die
  Standardsprache (Texte in `src/shared/i18n/appTexts.ts`). `npm run pwa-assets` färbt vorher `public/icon.svg` (`scripts/icons.ts`) und nimmt die Farbe
  auch als Icon-Hintergrund. Gleiche Lösung wie in der Druckwarteschlange.
- **Sprachen (Phase 4):** Englisch und Deutsch, eigenes Modul ohne Bibliothek. Kern in beiden Apps gleich
  (`src/shared/i18n/core.ts`, `src/client/i18n/store.ts`, `test/unit/i18n-core.test.ts`): Sprachauswahl,
  Zahlen, Plural, Datum TT-MM-JJJJ mit 24 h in allen Sprachen, relative Zeit. Wörterbücher als TypeScript-Objekte,
  `en.ts` ist die Quelle, `de.ts` hat deren Typ (fehlender Schlüssel = Typfehler), Schlüssel je Bereich gruppiert:
  `src/shared/i18n/api/` (was auch der Worker braucht: Fehler, zod-Meldungen unter `validation`, Kategorie-Prüfung)
  und `src/client/i18n/{en,de}.ts` (Oberfläche, enthält `api`). Jede Sprache ist ein eigener Chunk; `main.tsx` lädt
  die aktive vor dem ersten Rendern, ein Wechsel baut den Router neu auf (`key={language}`). Reihenfolge: Sprache
  des Kontos (`account_settings`, `PATCH /api/auth/me`) > Standard der Instanz; die zuletzt aktive Sprache merkt
  sich das Gerät in localStorage (Login, Offline-Start). Keine Browsersprache. Der Client schickt
  `Accept-Language`; der Worker formuliert Fehler je Anfrage (`requestMessages`), ohne Header in der
  Standardsprache. Services werfen `AppError(code, status, (m) => m.…)`. Daten werden nicht übersetzt, außer die
  Anzeige der eingebauten Kategorie „Sonstiges“ (`categoryName`/`categoryValue` in `client/i18n`).
- **PWA:** `vite-plugin-pwa` (`generateSW`, `registerType: 'prompt'`, nur im Build aktiv). App-Shell precached,
  `GET /api/items|locations|categories` NetworkFirst (Cache `api-data`), Bilder CacheFirst (`api-images`),
  zxing-WASM zur Laufzeit. Schreiben braucht Netz: offline sind Schreib-Knöpfe gesperrt (`useOnline`).
  `UpdatePrompt` zeigt neue Versionen an; Abmelden leert die `api-*`-Caches.
- **QR & Etiketten:** QR-Inhalt `${PUBLIC_BASE_URL || Origin}/item/:id` bzw. `/location/:id`. Der Scanner
  (`/scan`, BarcodeDetector oder zxing-wasm von der eigenen Origin) wertet nur den Pfad aus. Etiketten unter
  `/print-labels` (A4 3×8, 62×29 mm, 30×15 mm) mit `@page`-CSS und `window.print()`. Scanner und Etiketten
  sind eigene Chunks (`React.lazy`).
- **Backups:** Cron-Trigger `0 3 * * SUN` (UTC, `triggers.crons` in `wrangler.jsonc`) ruft `scheduled` in
  `src/worker/index.ts` auf. Der legt den Inhalt von `/api/export` als `backups/inventar-<Zeitpunkt>.json`
  im R2-Bucket ab und behält die neuesten 5 (`services/backups.ts`). Unter Mehr › Backups: Liste, Download,
  „Jetzt sichern“. Lokal auslösen: `POST /cdn-cgi/local/explorer/api/local/scheduled?worker=inventory-app`
  mit Body `{"cron":"0 3 * * SUN"}`. Zusätzlich D1 Time Travel (7 Tage, gratis).

## Ordnerstruktur

```
README.md               Überblick für GitHub (Screenshots, Funktionen, lokal starten, Anpassen, KI-Hinweis, Lizenz)
LICENSE                 MIT
app.config.ts           Einstellungen der Instanz: Sprache, Namen, Akzentfarbe (README „Anpassen“); eigene Werte in
                        app.config.local.json (ignoriert, hier `{"language": "de"}`)
.github/                workflows/ci.yml (format:check, typecheck, test, build mit Node 24 und LTS bei Push auf
                        main und PRs), workflows/release.yml (Tag v* → Deploy + GitHub-Release), dependabot.yml,
                        CODEOWNERS (alles @CaptainUnbrauchbar)
.vscode/settings.json   Nur Explorer-Gruppierung (File Nesting) der Konfigurationsdateien
wrangler.jsonc          Worker-, D1-, R2-, Assets-Konfiguration
worker-configuration.d.ts  Erzeugt von `npm run cf-typegen` (Env + Runtime-Typen), eingecheckt
vite.config.ts          React, Tailwind, Cloudflare-Plugin, PWA, Einstellungen (Plugin `app-config`)
vitest.config.ts        Projekte `unit` (Node) und `api` (workerd über @cloudflare/vitest-plugin)
tsconfig.json           Referenzen auf tsconfig.{shared,app,worker,node}.json und test/tsconfig.json
migrations/             D1-Migrationen 0001_init, 0002_stock_level, 0003_login_attempts, 0004_categories,
                        0005_app_password, 0006_item_price, 0007_filament_zusatz, 0008_api_tokens,
                        0009_account_settings
                        (nie nachträglich ändern)
db/seed.sql             Beispieldaten für lokal (3 Orte, 8 Teile, feste IDs 1–3 bzw. 1–8; Preise für 1, 6, 7, 8)
scripts/                Plattformübergreifende Node-Hilfsskripte: db-reset.mjs, app-config.ts +
                        load-app-config.ts (Einstellungen), accent.ts (Akzentpalette, nur Build), icons.ts (färbt
                        public/icon.svg)
docs/                   PLAN.md (Phasenplan), API.md, DEPLOY.md (Cloudflare, Handy, Updates), AGENT.md
                        (Anleitung für KI-Agenten, die die API benutzen), screenshots/ (README-Bilder, 390 × 844
                        bei 2×, aus den Beispieldaten)
public/                 icon.svg und daraus erzeugte PWA-Icons (`npm run pwa-assets`, eingecheckt)
pwa-assets.config.ts    Konfiguration für die Icon-Erzeugung (Hintergrund in der Akzentfarbe)
src/shared/             schemas.ts, categories.ts, filament.ts, spools.ts, stock.ts, format.ts, images.ts,
                        password.ts, price.ts, limits.ts, i18n/ (core.ts, appTexts.ts, api/ mit en, de, index)
src/worker/             index.ts (Hono-App, Auth-Middleware, onError), env.ts, lib/ (errors, openapi, auth,
                        session, i18n), routes/, services/
src/client/             main.tsx, App.tsx (Routen), index.css (Tailwind-Komponentenklassen), api/ (client,
                        queries, useQuantityActions), i18n/ (store, index, en, de), lib/ (DOM-freie Logik:
                        search, itemForm, categoryForm, attributes, locations, scan, labels, format; dazu theme,
                        toast, image, online), components/, pages/
test/unit/              Unit-Tests für src/shared/, scripts/accent.ts + app-config.ts und (in client/) für die
                        DOM-freie Logik aus src/client/lib/; setup.ts lädt das deutsche Wörterbuch
test/api/               API-Tests; setup.ts setzt vor jedem Test die DB auf den Seed-Stand zurück
```

## Datenmodell (D1)

- `locations(id, name, parent_id → locations, notes, created_at)` – Hierarchie Regal › Kiste › Fach.
- `login_attempts(ip, failures, window_start)` – Login-Sperre. `ip` ist eine IPv4-Adresse, ein IPv6-/64-Netz
  oder `*` (alle zusammen).
- `app_password(id = 1, password_hash, salt, version, env_fingerprint, updated_at)` – in der App gesetztes
  Passwort, höchstens eine Zeile. Nicht im Export und nicht in den Backups.
- `api_tokens(id, name, token_hash UNIQUE, prefix, created_at, last_used_at)` – API-Tokens für Skripte und
  KI-Agenten, höchstens 10. Token `inv_` + 43 Zeichen base64url, gespeichert nur als SHA-256, `prefix` = erste 9
  Zeichen, `last_used_at` höchstens stündlich. Nicht im Export und nicht in den Backups.
- `account_settings(id = 1, language, updated_at)` – Sprache des Kontos (`en`/`de`, `NULL` = Standard der Instanz).
  Nicht im Export und nicht in den Backups.
- `categories(id, name UNIQUE NOCASE, item_type, unit, estimate, fields JSON, summary JSON, created_at,
  updated_at)` – Felder im Formular, Standard-Einheit, Chips auf der Card. Teile verweisen über den Namen
  (`items.category`). Ein Teil mit unbekannter Kategorie legt sie ohne Felder an. „Filament“ und „Sonstiges“
  sind nicht umbenenn- oder löschbar. Filament-Kategorien haben immer `nenngewicht_g`, `leergewicht_g`,
  `bruttogewicht_g` (`FILAMENT_WEIGHT_FIELDS`, nicht in der DB).
- `items(id, item_type 'part'|'filament', name, category, location_id → locations, quantity REAL,
  min_quantity, stock_level, unit, price, image_key, notes, attributes JSON, created_at, updated_at)`
- **Preis:** `price` in Euro, `NULL` = unbekannt. Bauteil: je Einheit (`unit`). Filament: die ganze Spule, Bezug
  `nenngewicht_g` (Spulen gibt es auch mit 750/800 g). Preis je kg und Wert des Bestands (gezählt
  `price × quantity`, Filament `price × quantity / nenngewicht_g`, geschätzt keiner) nur in
  `src/shared/price.ts`.
- IDs: `INTEGER PRIMARY KEY AUTOINCREMENT` – werden nie wiederverwendet, damit gedruckte QR-Etiketten
  nicht auf ein anderes Teil zeigen.
- Zeitstempel: ISO-8601 UTC als TEXT (`2026-12-11T14:03:00Z`).
- **Geschätzter Bestand:** `stock_level` `NULL` = gezählt; sonst `'low'|'medium'|'high'` (UI: Wenig/Mittel/Viel),
  nur für `part` (CHECK). Für Kleinteile, die man nicht zählt. `quantity` hat dann keine Bedeutung.
- „Bald leer“: geschätzt `stock_level = 'low'`, gezählt `min_quantity IS NOT NULL AND quantity <= min_quantity`.
  SQL in `IS_LOW_SQL` (`services/common.ts`), TypeScript in `isLowStock` (`src/shared/stock.ts`).
- `attributes`: flaches JSON-Objekt, Werte `string | number | boolean`. Keys deutsch, snake_case, ohne
  Umlaute, Einheit als Suffix (`gewinde`, `laenge_mm`, `kraft_kg`, `farbe_hex`, `temp_duese`).
  Bekannte Keys je Kategorie stehen in der Tabelle `categories`; freie Keys sind erlaubt. Entfernte Felder
  löschen keine Werte (sie erscheinen dann als freie Attribute).
- **Filament:** `quantity` = Netto-Restgewicht in g = `max(0, bruttogewicht_g − leergewicht_g)`.
  Füllstand = `quantity / nenngewicht_g`. Berechnung nur in `src/shared/filament.ts` (Client + Server).
- **Filament-Name:** `Material [Zusatz] Farbe` aus `material`, `zusatz`, `farbe_name` (`filamentName`), z. B.
  „PLA Basic Weiß“. „Matte“ gehört ins Material („PLA Matte“), Produktlinien wie Basic oder Texture in `zusatz`.
  Das Formular folgt der Regel, bis man den Namen selbst ändert (`autoName`, Knopf „Automatisch“); beim
  Bearbeiten nur, wenn der Name ihr entspricht. Abweichende Namen sind gewollte Ausnahmen.

## API (Kurzreferenz, Details in docs/API.md und `GET /api/openapi.json`)

- JSON in snake_case, identisch zu den DB-Spalten.
- Fehler: `{ "error": { "code": "…", "message": "deutsch" } }`, bei `validation_error` zusätzlich
  `details: [{ path, message }]`. Services werfen `AppError` (`src/worker/lib/errors.ts`), `app.onError`
  formatiert. Body ohne `Content-Type: application/json` → 415.
- Listen haben die Form `{ "items": [...] }`, `{ "locations": [...] }` bzw. `{ "categories": [...] }`.
- `attributes` ist in der API ein Objekt, kein String. `PATCH` ersetzt `attributes` komplett.
- `POST /api/items` ohne `name`: bei Filament gebaut aus Material, Zusatz und Farbe, sonst 400. `PATCH` benennt
  nie selbst um.
- Items enthalten zusätzlich `location_path` und `is_low`.
- `stock_level` per `PATCH` setzen; `adjust` auf ein geschätztes Teil → 400. Zurück zum Zählen:
  `PATCH { "stock_level": null, "quantity": … }`.
- Fotos: `PUT …/image` mit rohem `image/webp`/`image/jpeg`-Body (≤ 300 KB), R2-Key `items/{id}/{uuid}.webp`.
- `GET /api/auth/me` (ohne Anmeldung) liefert `authenticated`, `auth_required`, `password_configured`,
  `public_base_url`, `language` (Konto, sonst `null`) und `default_language`.
- Fehlermeldungen in der Sprache aus `Accept-Language` (`en`/`de`), sonst Standard der Instanz; `code` bleibt gleich.

```
GET    /api/items?q=&type=&category=&location_id=&low=1     Liste/Suche
GET    /api/items/:id            POST /api/items             PATCH/DELETE /api/items/:id
POST   /api/items/:id/adjust     { "delta": -5 }             atomar, nie < 0
POST   /api/items/:id/weigh      { "bruttogewicht_g": 812 }  setzt Netto-Restgewicht
PUT    /api/items/:id/image      (Body: image/webp)          DELETE /api/items/:id/image
GET    /api/images/:key
GET    /api/locations            POST /api/locations         GET/PATCH/DELETE /api/locations/:id
GET    /api/categories           POST /api/categories        PATCH/DELETE /api/categories/:id
GET    /api/export               (komplettes JSON-Backup inkl. Kategorien)
GET    /api/backups              POST /api/backups (jetzt sichern)  GET /api/backups/:name
POST   /api/auth/login | /api/auth/logout                    GET /api/auth/me
PATCH  /api/auth/me              { "language": "de" | "en" | null }  nur Session
POST   /api/auth/password        { "current_password": "…", "new_password": "…" }  mind. 8 Zeichen, nur Session
GET    /api/tokens               POST /api/tokens { "name": "…" }  DELETE /api/tokens/:id   nur Session
```

## Konventionen

- TypeScript strict, kein `any`. zod-Schemas in `src/shared/schemas.ts` sind die einzige Quelle für
  Validierung, Typen und OpenAPI. Der Client importiert daraus nur Typen (`import type`), damit zod nicht
  im Bundle landet.
- Bezeichner, Dateinamen, DB-Spalten: Englisch. Kommentare: Deutsch, sparsam.
- **UI-Texte nur über die Wörterbücher** (`useT()` in Komponenten, `getT()` außerhalb), nie fest im Code: neuer
  Text erst in `en.ts`, dann in `de.ts` (Du-Form). Meldungen, die auch der Worker braucht, in
  `src/shared/i18n/api/`. Formatierung über `client/lib/format.ts` (Sprache der App), nicht direkt aus `src/shared`.
- SQL nur in `src/worker/services/`, immer mit `.bind()`, nie per String-Verkettung.
- Schemaänderungen nur als neue Datei in `migrations/`. Bereits angewendete Migrationen nicht ändern.
- `updated_at` setzt der Service bei jeder Änderung.
- Mengenänderungen über `adjust`/`weigh` statt `PATCH quantity`, damit Rechenlogik und Atomarität greifen.
- UI mobile-first: Basis-Styles für Handy, `lg:` für Desktop. Touch-Ziele ≥ 48 px. Card-Layout statt
  Tabellen. Keine `window.confirm/alert`, sondern eigene Dialoge (`BottomSheet`, `ConfirmDialog`).
  `BottomSheet` rendert per Portal unter `<body>` und stoppt `submit` – sonst steckt ein Sheet-Formular
  im Seitenformular, und der Browser schickt es nativ ab (Seite lädt neu, nichts wird gespeichert).
  Fokus im Dialog per `data-autofocus` (React schreibt `autoFocus` nicht ins DOM).
- Zahlen im UI im Format der Sprache (`1.75 mm` / `1,75 mm`). Eingabefelder akzeptieren Komma und Punkt.
- Dark Mode über Tailwind-Variante `dark:` (Klasse auf `<html>`, Einstellung System/Hell/Dunkel).
- App-Namen nie fest in den Code schreiben, sondern `appName()`/`inventoryTitle()` aus `client/i18n` (Seitentitel:
  `` `${t.more.title} · ${appName()}` ``).
- Akzentfarbe nur als `accent-*`, nie `amber-*` direkt. `amber` steht nur für Warnhinweise (Spule ohne Leergewicht,
  QR-Codes auf localhost) und „Mittel“ beim geschätzten Bestand (Ampel mit Rot und Grün).
- Secrets nie ins Repo: `.dev.vars` ist ignoriert, `.dev.vars.example` ist eingecheckt.

## Befehle

```
npm run dev          Vite + Worker lokal auf http://localhost:5173 (wendet vorher ausstehende Migrationen an).
                     Hängt die Seite nach einem automatischen Neustart des Dev-Servers: beenden und neu starten
npm run db:migrate   Migrationen lokal anwenden
npm run db:seed      Beispieldaten laden (nur in leere DB, sonst ID-Konflikt → db:reset)
npm run db:reset     Lokale DB und lokale Fotos löschen, migrieren, seeden. Dev-Server vorher beenden (Windows sperrt die Datei)
npm run typecheck    tsc -b für Shared, Client, Worker, Node-Konfig und Tests
npm run test         Vitest 5: Unit-Tests (Node) + API-Tests (workerd, lokale D1). Unter Windows aus einem Pfad
                     mit großem Laufwerksbuchstaben starten (`cd "C:/…"`), sonst bricht vitest.config.ts ab
npm run build        Produktions-Build nach dist/ (inkl. Service Worker)
npm run preview      Build + lokal wie in Produktion (Anmeldung aktiv: APP_PASSWORD und SESSION_SECRET
                     in .dev.vars)
npm run deploy       Build, ausstehende Migrationen remote, wrangler deploy (Ersteinrichtung: docs/DEPLOY.md)
npm run db:migrate:remote  Nur die Migrationen remote einspielen (Wrangler fragt bei ausstehenden nach)
npm run pwa-assets   App-Icons in der Akzentfarbe aus app.config.ts erzeugen (färbt public/icon.svg; nach Änderung
                     an Icon oder Farbe)
npm run cf-typegen   worker-configuration.d.ts aus wrangler.jsonc erzeugen
npm run format       Prettier (Markdown ist ausgenommen); format:check prüft nur (CI)
```

- npm 11 führt Install-Skripte nur für Pakete in `allowScripts` (package.json) aus; derzeit `workerd`
  und `esbuild`. Neue Pakete mit Install-Skript erst prüfen, dann mit `npm install-scripts approve` freigeben.
- Wrangler zeigt ein Werbebanner für die `cf`-CLI; `WRANGLER_HIDE_BANNER=true` blendet es aus.
  `cf` nicht ohne Rückfrage installieren oder ausführen.

## Zugriff für KI-Agenten

- **Lesen lokal:** `npx wrangler d1 execute inventory --local --command "SELECT id, name, quantity FROM items"`
- **Anleitung:** [docs/AGENT.md](docs/AGENT.md) beschreibt die API für Agenten (Token als `INV_TOKEN`). Bei
  Änderungen an der API dort mitpflegen.
- **Remote:** jede Anfrage mit `-H "Authorization: Bearer $INV_TOKEN"` (Token aus Mehr › Für Skripte und
  KI-Agenten); ohne Token 401.
- **Schreiben:** bevorzugt über die API, weil dort Filament-Rechnung, Validierung und `updated_at` greifen.
  Lokal mit `AUTH_DISABLED=true` ohne Token: `curl -X POST localhost:5173/api/items/3/adjust -d '{"delta":-2}'`
  (mit `-H "Content-Type: application/json"`). Remote mit `-H "Authorization: Bearer $INV_TOKEN"`.
- **Geplant:** MCP-Endpunkt `/mcp` im selben Worker (Tools wie `search_items`, `adjust_quantity`,
  `weigh_filament`), der die Services direkt nutzt.
