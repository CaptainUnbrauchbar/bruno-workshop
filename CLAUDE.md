# Werkstatt-Inventar (PWA)

Persönliche, mobile-first Inventar-App (UI komplett Deutsch) für Werkstatt-Kleinteile, Mechanik-Bauteile,
3D-Druck-Filamente und alles andere für DIY-Projekte. Single-User. Ein Cloudflare Worker liefert API + SPA,
Daten in D1 (SQLite), Bilder in R2.

> **Status:** Phase 1 (Fundament) und Phase 2 (Kern-UI) abgeschlossen am 2026-12-11. Nächster Schritt ist
> Phase 3 (PWA & Extras: Bilder, QR, Etiketten, Login, Offline) laut [docs/PLAN.md](docs/PLAN.md).
> PWA, Login-Seite und Scanner fehlen noch. Abweichungen vom Plan: PLAN.md, Abschnitte „Abweichungen vom
> Plan“ (Phase 1: A1–A8, Phase 2: B1–B10).

## Arbeitsweise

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
  `wrangler.jsonc`). Secrets (`APP_PASSWORD`, `API_TOKEN`, `AUTH_DISABLED`) sind in `src/worker/env.ts` typisiert.
- **Schichten im Worker:** `routes/` (HTTP, Validierung mit zod) → `services/` (Logik + SQL) → D1/R2.
  Services importieren nichts aus Hono, damit sie für einen späteren MCP-Server wiederverwendbar sind.
- **Geteilter Code:** `src/shared/` enthält zod-Schemas, Typen, Kategorie-Vorlagen und die Filament-Logik.
  Darf weder DOM- noch Workers-APIs nutzen.
- **Frontend:** React + React Router (Library-Modus) + TanStack Query (Server-State, optimistische Updates)
  + Tailwind 4 + lucide-react. Die gecachte Gesamtliste (`['items']`) ist die einzige Quelle: Suche, Filter,
  Einzelteil, Kategorien und Ortsdetail werden daraus abgeleitet (sofort, auch offline). Mengen-Mutationen
  tragen `mutationKey: ['quantity']` und rechnen optimistisch mit `src/shared/filament.ts`/`stock.ts`.
  Das Suchfeld hat lokalen Zustand und führt die URL nach, weil Router-Navigationen als Transition laufen.
- **Bilder:** Werden im Browser auf max. 800 px Breite als WebP (< 100 KB) komprimiert, dann per
  `PUT /api/items/:id/image` nach R2 (`items/{id}/{uuid}.webp`). Ausgeliefert nur über den Worker.
- **Auth:** `APP_PASSWORD` → Login setzt HMAC-signiertes Session-Cookie (HttpOnly, Secure, SameSite=Lax).
  `API_TOKEN` → `Authorization: Bearer …` für Agenten/Skripte. `AUTH_DISABLED=true` nur lokal.
  Fehlt `APP_PASSWORD` in Produktion, verweigert die API den Zugriff (fail closed).
- **PWA:** `vite-plugin-pwa` (Workbox). App-Shell precached, `GET /api/items|locations` NetworkFirst
  (Offline-Lesen), Bilder CacheFirst. Schreiben braucht Netz.

## Ordnerstruktur

```
wrangler.jsonc          Worker-, D1-, R2-, Assets-Konfiguration
worker-configuration.d.ts  Erzeugt von `npm run cf-typegen` (Env + Runtime-Typen), eingecheckt
vite.config.ts          React, Tailwind, Cloudflare-Plugin (ab Phase 3 zusätzlich PWA)
vitest.config.ts        Projekte `unit` (Node) und `api` (workerd über @cloudflare/vitest-plugin)
tsconfig.json           Referenzen auf tsconfig.{shared,app,worker,node}.json und test/tsconfig.json
migrations/             D1-Migrationen 0001_init.sql, 0002_stock_level.sql (nie nachträglich ändern)
db/seed.sql             Beispieldaten für lokal (3 Orte, 8 Teile, feste IDs 1–3 bzw. 1–8)
scripts/                Plattformübergreifende Node-Hilfsskripte (db-reset.mjs)
docs/                   PLAN.md (Phasenplan), API.md, später DEPLOY.md
public/                 Icons, statische Dateien (ab Phase 3)
src/shared/             schemas.ts, categories.ts, filament.ts, stock.ts, format.ts
src/worker/             index.ts (Hono-App, onError), env.ts, lib/ (errors, openapi), routes/, services/
src/client/             main.tsx, App.tsx (Routen), index.css (Tailwind-Komponentenklassen), api/ (client,
                        queries, useQuantityActions), lib/ (DOM-freie Logik: search, itemForm, attributes,
                        locations; dazu theme, toast), components/, pages/
test/unit/              Unit-Tests für src/shared/ und (in client/) für die DOM-freie Logik aus src/client/lib/
test/api/               API-Tests; setup.ts setzt vor jedem Test die DB auf den Seed-Stand zurück
```

## Datenmodell (D1)

- `locations(id, name, parent_id → locations, notes, created_at)` – Hierarchie Regal › Kiste › Fach.
- `items(id, item_type 'part'|'filament', name, category, location_id → locations, quantity REAL,
  min_quantity, stock_level, unit, image_key, notes, attributes JSON, created_at, updated_at)`
- IDs: `INTEGER PRIMARY KEY AUTOINCREMENT` – werden nie wiederverwendet, damit gedruckte QR-Etiketten
  nicht auf ein anderes Teil zeigen.
- Zeitstempel: ISO-8601 UTC als TEXT (`2026-12-11T14:03:00Z`).
- **Geschätzter Bestand:** `stock_level` `NULL` = gezählt; sonst `'low'|'medium'|'high'` (UI: Wenig/Mittel/Viel),
  nur für `part` (CHECK). Für Kleinteile, die man nicht zählt. `quantity` hat dann keine Bedeutung.
- „Bald leer“: geschätzt `stock_level = 'low'`, gezählt `min_quantity IS NOT NULL AND quantity <= min_quantity`.
  SQL in `IS_LOW_SQL` (`services/common.ts`), TypeScript in `isLowStock` (`src/shared/stock.ts`).
- `attributes`: flaches JSON-Objekt, Werte `string | number | boolean`. Keys deutsch, snake_case, ohne
  Umlaute, Einheit als Suffix (`gewinde`, `laenge_mm`, `kraft_kg`, `farbe_hex`, `temp_duese`).
  Bekannte Keys je Kategorie stehen in `src/shared/categories.ts`; freie Keys sind erlaubt.
- **Filament:** `quantity` = Netto-Restgewicht in g = `max(0, bruttogewicht_g − leergewicht_g)`.
  Füllstand = `quantity / nenngewicht_g`. Berechnung nur in `src/shared/filament.ts` (Client + Server).

## API (Kurzreferenz, Details in docs/API.md und `GET /api/openapi.json`)

- JSON in snake_case, identisch zu den DB-Spalten.
- Fehler: `{ "error": { "code": "…", "message": "deutsch" } }`, bei `validation_error` zusätzlich
  `details: [{ path, message }]`. Services werfen `AppError` (`src/worker/lib/errors.ts`), `app.onError`
  formatiert. Body ohne `Content-Type: application/json` → 415.
- Listen haben die Form `{ "items": [...] }` bzw. `{ "locations": [...] }`.
- `attributes` ist in der API ein Objekt, kein String. `PATCH` ersetzt `attributes` komplett.
- Items enthalten zusätzlich `location_path` und `is_low`.
- `stock_level` per `PATCH` setzen; `adjust` auf ein geschätztes Teil → 400. Zurück zum Zählen:
  `PATCH { "stock_level": null, "quantity": … }`.

```
GET    /api/items?q=&type=&category=&location_id=&low=1     Liste/Suche
GET    /api/items/:id            POST /api/items             PATCH/DELETE /api/items/:id
POST   /api/items/:id/adjust     { "delta": -5 }             atomar, nie < 0
POST   /api/items/:id/weigh      { "bruttogewicht_g": 812 }  setzt Netto-Restgewicht
PUT    /api/items/:id/image      (Body: image/webp)          DELETE /api/items/:id/image
GET    /api/images/:key
GET    /api/locations            POST /api/locations         GET/PATCH/DELETE /api/locations/:id
GET    /api/categories           GET /api/export (komplettes JSON-Backup)
POST   /api/auth/login | /api/auth/logout                    GET /api/auth/me
```

## Konventionen

- TypeScript strict, kein `any`. zod-Schemas in `src/shared/schemas.ts` sind die einzige Quelle für
  Validierung, Typen und OpenAPI. Der Client importiert daraus nur Typen (`import type`), damit zod nicht
  im Bundle landet.
- Bezeichner, Dateinamen, DB-Spalten: Englisch. UI-Texte: Deutsch, Du-Form. Kommentare: Deutsch, sparsam.
- SQL nur in `src/worker/services/`, immer mit `.bind()`, nie per String-Verkettung.
- Schemaänderungen nur als neue Datei in `migrations/`. Bereits angewendete Migrationen nicht ändern.
- `updated_at` setzt der Service bei jeder Änderung.
- Mengenänderungen über `adjust`/`weigh` statt `PATCH quantity`, damit Rechenlogik und Atomarität greifen.
- UI mobile-first: Basis-Styles für Handy, `lg:` für Desktop. Touch-Ziele ≥ 48 px. Card-Layout statt
  Tabellen. Keine `window.confirm/alert`, sondern eigene Dialoge (`BottomSheet`, `ConfirmDialog`).
  Fokus im Dialog per `data-autofocus` (React schreibt `autoFocus` nicht ins DOM).
- Zahlen im UI im deutschen Format (`1,75 mm`). Eingabefelder akzeptieren Komma und Punkt.
- Dark Mode über Tailwind-Variante `dark:` (Klasse auf `<html>`, Einstellung System/Hell/Dunkel).
- Secrets nie ins Repo: `.dev.vars` ist ignoriert, `.dev.vars.example` ist eingecheckt.

## Befehle

```
npm run dev          Vite + Worker lokal auf http://localhost:5173 (wendet vorher ausstehende Migrationen an).
                     Hängt die Seite nach einem automatischen Neustart des Dev-Servers: beenden und neu starten
npm run db:migrate   Migrationen lokal anwenden
npm run db:seed      Beispieldaten laden (nur in leere DB, sonst ID-Konflikt → db:reset)
npm run db:reset     Lokale DB löschen, migrieren, seeden. Dev-Server vorher beenden (Windows sperrt die Datei)
npm run typecheck    tsc -b für Shared, Client, Worker, Node-Konfig und Tests
npm run test         Vitest 5: Unit-Tests (Node) + API-Tests (workerd, lokale D1)
npm run build        Produktions-Build nach dist/
npm run deploy       Build + wrangler deploy
npm run cf-typegen   worker-configuration.d.ts aus wrangler.jsonc erzeugen
npm run format       Prettier (Markdown ist ausgenommen)
```

- npm 11 führt Install-Skripte nur für Pakete in `allowScripts` (package.json) aus; derzeit `workerd`
  und `esbuild`. Neue Pakete mit Install-Skript erst prüfen, dann mit `npm install-scripts approve` freigeben.
- Wrangler zeigt ein Werbebanner für die `cf`-CLI; `WRANGLER_HIDE_BANNER=true` blendet es aus.
  `cf` nicht ohne Rückfrage installieren oder ausführen.

## Zugriff für KI-Agenten

- **Lesen lokal:** `npx wrangler d1 execute inventory --local --command "SELECT id, name, quantity FROM items"`
- **Schreiben:** bevorzugt über die API, weil dort Filament-Rechnung, Validierung und `updated_at` greifen.
  Lokal mit `AUTH_DISABLED=true` ohne Token: `curl -X POST localhost:5173/api/items/3/adjust -d '{"delta":-2}'`
  (mit `-H "Content-Type: application/json"`). Remote mit `-H "Authorization: Bearer $API_TOKEN"`.
- **Geplant:** MCP-Endpunkt `/mcp` im selben Worker (Tools wie `search_items`, `adjust_quantity`,
  `weigh_filament`), der die Services direkt nutzt.
