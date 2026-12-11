# Implementierungsplan – Werkstatt-Inventar

Arbeitsplan für die Phasen 1–3. Architektur und Konventionen stehen in [../CLAUDE.md](../CLAUDE.md);
dieses Dokument enthält die konkreten Aufgaben, Detailentscheidungen und Abnahmekriterien.

## Status

| Phase | Inhalt | Status |
|---|---|---|
| 0 | Planung, CLAUDE.md, dieser Plan | ✅ abgeschlossen 2026-12-11 |
| 1 | Fundament: Setup, Wrangler, D1-Migrationen, Seed, API, Tests | ✅ abgeschlossen 2026-12-11 |
| 2 | Kern-UI: Mobile + Desktop, Suche, Quick-Actions, Formular, Filament | ✅ abgeschlossen 2026-12-11 |
| 3 | PWA & Extras: Bilder/R2, QR-Scanner, Etiketten, Login, Offline-Cache | 🔧 Code fertig, lokal abgenommen und deployt (2026-12-11, inkl. Ergänzung Kategorien/Spulen und Migration 0004 remote); Handy-, Druck- und Installationstest offen |

## Arbeitsweise

- Phasen strikt nacheinander. **Vor jeder Phase das „Go“ des Nutzers abwarten.**
- Am Ende einer Phase: Abnahmekriterien prüfen (Befehle wirklich ausführen), Status-Tabelle oben
  aktualisieren, CLAUDE.md nachziehen (z. B. „geplant“-Hinweise entfernen), dem Nutzer kurz berichten.
- Kommunikation und UI auf Deutsch.
- Entwicklungsrechner ist Windows 11: npm-Skripte müssen plattformübergreifend laufen
  (Node-Skripte statt `rm -rf`, keine Bash-Spezialitäten in `package.json`).
- Projekt liegt bewusst außerhalb von OneDrive (`C:\Users\daflo\Projects\inventory-app`).

## Getroffene Entscheidungen

| # | Entscheidung | Begründung |
|---|---|---|
| 1 | Ein Worker mit Static Assets statt Pages Functions | Aktuelle Cloudflare-Empfehlung, API + SPA auf einer Origin, kein CORS |
| 2 | `@cloudflare/vite-plugin` für `npm run dev` | Ein Prozess mit HMR, Worker läuft in workerd mit lokaler D1/R2, nutzt `wrangler.jsonc` und `.wrangler/state` wie die Wrangler-CLI |
| 3 | QR-Scan mit `barcode-detector` statt `html5-qrcode` | Android Chrome hat native BarcodeDetector-API; WASM-Fallback (`zxing-wasm`) wird selbst ausgeliefert, kein CDN, offline-fähig |
| 4 | Filament-Attribut `nenngewicht_g` zusätzlich | Ohne Füllmenge einer vollen Spule kein Füllstand in Prozent |
| 5 | `unit` als freier Text, Vorschläge Stk / g / m / ml | Inventar soll nicht auf Kleinteile begrenzt sein; Filament ist per CHECK immer `g` |
| 6 | `API_TOKEN` (Bearer), `/api/openapi.json`, `/api/export` | Einfacher Zugriff für KI-Agenten und Skripte, Backup |
| 7 | IDs `INTEGER AUTOINCREMENT`, nie wiederverwendet | Kurze QR-Inhalte, gedruckte Etiketten zeigen nie auf ein anderes Teil |
| 8 | Suche im Client über die gecachte Gesamtliste, zusätzlich `?q=` serverseitig | Sofort und offline in der App; Server-Suche für Agenten |
| 9 | Login-Sperre über D1-Tabelle `login_attempts` | Schutz gegen PIN-Raten, funktioniert lokal und remote identisch |
| 10 | Session-Schlüssel aus `APP_PASSWORD` abgeleitet | Nur ein Secret nötig; Passwortwechsel meldet alle Geräte ab |

## Stack (Versionen Stand 2026-12-11)

✔ = installiert und geprüft (Phase 1 bzw. 2). Node 26.7, npm 11.19.

| Paket | Version | Hinweis |
|---|---|---|
| vite | 8.4 ✔ | |
| @vitejs/plugin-react | 6.3 ✔ | |
| **@cloudflare/vite-plugin** | **~1.72.1** ✔ (nicht 2.0) | 2.0 liest `wrangler.jsonc` nicht mehr, siehe Abweichung A1. Bringt eigenes wrangler 4.171 / workerd 1.20261201 mit |
| wrangler | 4.173 ✔ | Zeigt ein Banner für die neue `cf`-CLI; ausblendbar mit `WRANGLER_HIDE_BANNER=true` |
| hono | 5.0 ✔ | |
| @hono/zod-openapi | 1.6 ✔ | Peer: zod ^4, hono >= 4.10. Mit Hono 5 getestet: läuft |
| zod | 4.6 ✔ | Deutsche Fehlermeldungen über `zod/v4/locales/de.js` |
| react / react-dom | 19.3 ✔ | |
| react-router | 8.5 ✔ | Library-Modus (`createBrowserRouter`), `RouterProvider` aus `react-router/dom` |
| @tanstack/react-query | 5.108 ✔ | |
| tailwindcss + @tailwindcss/vite | 4.3 ✔ | |
| **lucide-react** | **1.89** ✔ | Icons, siehe Abweichung B1. In 1.x heißen einige Icons anders (`Trash`, `TriangleExclamationPoint`) |
| vite-plugin-pwa + @vite-pwa/assets-generator | 2.0 ✔ | Peer: vite bis ^8. Dazu `workbox-window` 7.4 |
| **barcode-detector** | **3.2.5** ✔ (exakt) | Bringt `zxing-wasm` 3.1.8 mit (exakt), siehe Abweichung C2 |
| qrcode | 1.5 ✔ | SVG-Ausgabe für Etiketten, Typen aus `@types/qrcode` |
| **vitest** | **5.1** ✔ | Siehe Abweichung A2 |
| **@cloudflare/vitest-plugin** | **1.11** ✔ | Nachfolger von `@cloudflare/vitest-pool-workers` (umbenannt). Peer: vitest ^4.1 \|\| ^5 |
| typescript | 7.0 ✔ | `tsc -b` mit Projekt-Referenzen läuft |
| prettier | 3.10 ✔ | `npm run format` |
| cloudflared (npm) | 0.9 | Nicht installiert, siehe Abweichung C7 |

Beim Installieren Peer-Warnungen ernst nehmen und die Versionen hier aktualisieren.

## Abweichungen vom Plan (Phase 1)

| # | Abweichung | Grund |
|---|---|---|
| A1 | `@cloudflare/vite-plugin` auf `~1.72.1` festgelegt statt 2.0 | 2.0 (erschienen 2026-12-08) verlangt `cloudflare.config.ts` aus dem neuen Paket `cf` und ignoriert `wrangler.jsonc`. Wrangler-CLI, D1-Befehle und Vitest-Plugin nutzen aber `wrangler.jsonc`. 1.72.1 unterstützt Vite 8. **Später als eigene Aufgabe prüfen:** Umstieg auf `cloudflare.config.ts` + `cf`-CLI, sobald das Ökosystem (wrangler, vitest-plugin, Doku) nachgezogen hat. |
| A2 | Vitest 5.1 statt 4.x, `@cloudflare/vitest-plugin` statt `@cloudflare/vitest-pool-workers` | Das alte Paket ist umbenannt und veraltet und brachte 7 Sicherheitslücken (alte miniflare/wrangler-Kopie). Der Nachfolger unterstützt Vitest 5, damit entfällt der Grund für Vitest 4. Konfiguration über `cloudflareTest()` in `vitest.config.ts`, Requests über `exports.default.fetch()` aus `cloudflare:workers`. |
| A3 | `compatibility_date` bleibt `2026-12-01` | Das Vite-Plugin 1.72.1 bringt workerd 1.20261201 mit. Ein neueres Datum würde `npm run dev` brechen. |
| A4 | `"secrets": { "required": [] }` in `wrangler.jsonc`, `cf-typegen` mit `--strict-vars=false` *(in Phase 3 durch C9 ersetzt)* | Sonst übernimmt `wrangler types` die Werte aus der lokalen `.dev.vars` in den `Env`-Typ (nicht reproduzierbar). Secrets sind in `src/worker/env.ts` von Hand als optional typisiert. |
| A5 | `allowScripts` für `workerd` und `esbuild` in `package.json` | npm 11 führt Install-Skripte nur nach Freigabe aus. Freigabe per Paketname, damit Updates nicht erneut blockiert werden. |
| A6 | Zusätzliche Dateien | `tsconfig.base.json` (gemeinsame Optionen), `tsconfig.shared.json` (prüft, dass `src/shared/` nur die ES-Bibliothek nutzt), `test/tsconfig.json`, `vitest.config.ts`, `src/worker/lib/openapi.ts` (Router, Validierungsfehler, Response-Bausteine), `src/worker/services/common.ts` (Orts-CTE, Row-Mapping), `src/client/main.ts` (Platzhalter), `.prettierignore`, `worker-configuration.d.ts` (erzeugt, eingecheckt) |
| A7 | Kleine API-Ergänzungen | Fehler mit optionalem `details`-Array bei `validation_error`; falscher/fehlender Content-Type → 415; `DELETE /api/items/:id` löscht ein vorhandenes R2-Bild schon jetzt; Suche normalisiert Dezimalkomma (`1,75` findet `1.75`); `GET /api/export` mit `Content-Disposition` |
| A8 | Filament-Regel bei `PATCH` präzisiert | Geändertes Brutto- oder Leergewicht bestimmt die Menge. Eine ausdrücklich gesetzte `quantity` gewinnt nur bei unverändertem Bruttogewicht, weil das Formular immer alle Attribute mitschickt. |

---

## Phase 1 – Fundament

### Dateien

```
package.json, .gitignore, .prettierrc, .dev.vars.example
wrangler.jsonc, vite.config.ts, index.html (Platzhalter-Seite)
tsconfig.json (References) + tsconfig.app.json (DOM) + tsconfig.worker.json + tsconfig.node.json
migrations/0001_init.sql
db/seed.sql
scripts/db-reset.mjs
src/shared/schemas.ts, categories.ts, filament.ts, format.ts
src/worker/index.ts, env.ts
src/worker/lib/errors.ts
src/worker/routes/items.ts, locations.ts, categories.ts, export.ts
src/worker/services/items.ts, locations.ts
test/ (Vitest)
docs/API.md
```

### Setup
- `git init`, `.gitignore`: `node_modules`, `dist`, `.wrangler`, `.dev.vars`, `*.local`.
- `src/shared/` wird von beiden tsconfigs eingebunden, darf aber weder DOM- noch Workers-Typen nutzen.
- Binding-Typen mit `wrangler types` erzeugen (`npm run cf-typegen`).

### `package.json`-Skripte

```
"dev":        "npm run db:migrate && vite"
"build":      "tsc -b && vite build"
"preview":    "npm run build && vite preview"
"deploy":     "npm run build && wrangler deploy"
"db:migrate": "wrangler d1 migrations apply inventory --local"
"db:seed":    "wrangler d1 execute inventory --local --file=db/seed.sql"
"db:reset":   "node scripts/db-reset.mjs"   (löscht .wrangler/state/v3/d1, dann migrate + seed)
"typecheck":  "tsc -b --noEmit"
"test":       "vitest run"
"cf-typegen": "wrangler types"
```

### `wrangler.jsonc` (Gerüst)

```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "inventory-app",
  "main": "src/worker/index.ts",
  "compatibility_date": "2026-12-01",   // neuestes Datum, das die installierte workerd-Version kennt
  "assets": {
    "not_found_handling": "single-page-application",
    "run_worker_first": ["/api/*"]
  },
  "d1_databases": [{
    "binding": "DB",
    "database_name": "inventory",
    "database_id": "local-placeholder",   // nach `wrangler d1 create inventory` ersetzen
    "migrations_dir": "migrations"
  }],
  "r2_buckets": [{ "binding": "IMAGES", "bucket_name": "inventory-images" }],
  "vars": { "PUBLIC_BASE_URL": "" },
  "observability": { "enabled": true }
}
```

Secrets (`APP_PASSWORD`, `API_TOKEN`) nur per `wrangler secret put`; lokal in `.dev.vars`.
`.dev.vars.example`:

```
AUTH_DISABLED=true
# APP_PASSWORD=1234-bitte-ändern
# API_TOKEN=lokaler-test-token
```

### Migration `0001_init.sql` (Entwurf)

```sql
CREATE TABLE locations (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL CHECK (length(trim(name)) > 0),
  parent_id  INTEGER REFERENCES locations(id) ON DELETE RESTRICT,
  notes      TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX idx_locations_parent ON locations(parent_id);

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
  CHECK (item_type <> 'filament' OR unit = 'g')
);
CREATE INDEX idx_items_location ON items(location_id);
CREATE INDEX idx_items_type     ON items(item_type);
CREATE INDEX idx_items_category ON items(category);
```

Ein Ort mit Unterorten oder Teilen kann nicht gelöscht werden (RESTRICT). Die API meldet dann 409 mit
deutscher Meldung. D1 erzwingt Foreign Keys standardmäßig.

### Seed `db/seed.sql`

Lagerorte:

| id | Name | Eltern | Notiz |
|---|---|---|---|
| 1 | Werkstattregal | – | Regal über der Werkbank |
| 2 | Sortimentskasten Schrauben | 1 | Fächer A1–D6 |
| 3 | Filament-Trockenbox | – | Mit Silikagel und Hygrometer |

Teile:

| Name | Typ / Kategorie | Ort | Menge | Min | Attribute |
|---|---|---|---|---|---|
| Zylinderkopfschraube M3×10 | part / Schrauben | 2 | 180 Stk | 50 | gewinde M3, laenge_mm 10, kopfform Zylinderkopf, antrieb Innensechskant, norm ISO 4762, material Edelstahl A2 |
| Einschmelzgewinde M3 | part / Einschmelzgewinde | 2 | 35 Stk | 50 | gewinde M3, laenge_mm 5.7, aussendurchmesser_mm 4.6, material Messing → **bald leer** |
| Neodym-Scheibenmagnet 6×3 mm | part / Magnete | 2 | 40 Stk | 10 | form Scheibe, durchmesser_mm 6, hoehe_mm 3, guete N52, kraft_kg 1.0 |
| Stellring 8 mm | part / Stellringe | 1 | 6 Stk | 4 | innendurchmesser_mm 8, aussendurchmesser_mm 16, breite_mm 8, befestigung Madenschraube M4, material Stahl verzinkt |
| Trapezgewindespindel TR8×8, 300 mm | part / Spindeln | 1 | 2 Stk | – | gewinde TR8x8, durchmesser_mm 8, steigung_mm 8, laenge_mm 300, material Edelstahl, mutter Messing-Flanschmutter |
| Kugellager 608ZZ | part / Lager | 1 | 12 Stk | 4 | bezeichnung 608ZZ, innendurchmesser_mm 8, aussendurchmesser_mm 22, breite_mm 7 |
| PETG Schwarz | filament / Filament | 3 | 930 g | 200 | material PETG, hersteller eSUN, farbe_name Schwarz, farbe_hex #1A1A1A, durchmesser_mm 1.75, nenngewicht_g 1000, leergewicht_g 250, bruttogewicht_g 1180, temp_duese 240, temp_bett 80 |
| PLA Orange | filament / Filament | 3 | 165 g | 200 | material PLA, hersteller Polymaker, farbe_name Orange, farbe_hex #F57C00, durchmesser_mm 1.75, nenngewicht_g 1000, leergewicht_g 230, bruttogewicht_g 395, temp_duese 210, temp_bett 60 → **bald leer** |

### Geteilter Code (`src/shared/`)

- **`schemas.ts`:** zod-Schemas für `Location`, `Item`, `ItemCreate`, `ItemPatch`, `Adjust`, `Weigh`,
  `Attributes` (Record aus string/number/boolean, Keys `^[a-z][a-z0-9_]*$`) und das Fehlerformat.
  Typen per `z.infer`.
- **`filament.ts`:**
  - `netWeight(brutto, leer)` = `max(0, brutto − leer)`
  - `fillPercent(quantity, nenn)` mit Begrenzung auf 0–100
  - `syncFilament(attributes, quantity)`
  - Regel: Bei Filament wird `bruttogewicht_g = leergewicht_g + quantity` immer synchron gehalten
    (auch nach `adjust`), sobald `leergewicht_g` bekannt ist.
- **`categories.ts`:** Vorlagen. *Seit C15 liegen die Kategorien in D1; die Liste unten ist ihr Startbestand.*
  - Form: `{ name, item_type, unit, fields: FieldDef[], summary: string[] }`
  - `FieldDef = { key, label, kind: 'text'|'number'|'select'|'color', unit?, options?, default? }`
  - `summary` legt die Attribut-Chips auf der Card fest.
  - Vorlagen:
    - **Schrauben:** gewinde (M2–M8), laenge_mm, kopfform (Zylinderkopf, Senkkopf, Linsenkopf,
      Flachkopf, Sechskant), antrieb (Innensechskant, Torx, Kreuzschlitz), norm, material (Edelstahl A2,
      Edelstahl A4, Stahl verzinkt, Stahl 12.9 schwarz, Messing, Nylon)
    - **Muttern:** gewinde, form (Sechskant, Stopmutter, Vierkant, Hutmutter, Nutenstein), material
    - **Unterlegscheiben:** gewinde, aussendurchmesser_mm, material
    - **Einschmelzgewinde:** gewinde, laenge_mm, aussendurchmesser_mm, material
    - **Magnete:** form (Scheibe, Quader, Ring, Kugel), durchmesser_mm, hoehe_mm, laenge_mm, breite_mm,
      guete, kraft_kg
    - **Stellringe:** innendurchmesser_mm, aussendurchmesser_mm, breite_mm, befestigung, material
    - **Spindeln:** gewinde, durchmesser_mm, steigung_mm, laenge_mm, material, mutter
    - **Lager:** bezeichnung, innendurchmesser_mm, aussendurchmesser_mm, breite_mm
    - **Filament:** material (PLA, PETG, TPU, ABS, ASA, PA, PC), hersteller, farbe_name, farbe_hex,
      durchmesser_mm (1.75), nenngewicht_g (1000), leergewicht_g, bruttogewicht_g, temp_duese, temp_bett
    - **Sonstiges:** keine Vorschlagsfelder
- **`format.ts`:**
  - `formatNumber` mit de-DE und maximal 2 Nachkommastellen
  - `parseNumber` akzeptiert Komma und Punkt
  - `formatQuantity(item)` liefert z. B. `180 Stk` oder `930 g`
  - `normalizeSearch` setzt alles in Kleinbuchstaben, macht aus `×` ein `x` und vereinheitlicht Leerzeichen

### API-Verhalten (Worker)

Allgemein:
- Hono-App mit `@hono/zod-openapi`. Routen sind mit `createRoute` definiert, daraus entsteht `GET /api/openapi.json`.
- Fehler laufen über `AppError(code, status, message)` und `app.onError` und kommen immer als `{ error: { code, message } }`.
  - Codes: `not_found`, `validation_error`, `conflict`, `unauthorized`, `rate_limited`, `internal`.
- Listen haben die Form `{ "items": [...] }` bzw. `{ "locations": [...] }`, Einzelobjekte werden direkt zurückgegeben.

Teile (`/api/items`):
- `attributes` kommt in der API als JSON-Objekt, nicht als String. Jedes Item enthält zusätzlich `location_path`
  (z. B. `"Werkstattregal › Sortimentskasten Schrauben"`) und `is_low`.
- `GET /api/items`: Filter `q`, `type`, `category`, `location_id` und `low=1`.
  - `q` wird in Wörter zerlegt, jedes Wort muss vorkommen (`LIKE` über Name, Kategorie, Notizen, Ortspfad und Attribut-*Werte*).
  - Die Werte kommen per `json_each` aus `attributes`, die Keys nicht, damit z. B. „mm“ nicht alles findet.
- `POST` / `PATCH`:
  - `PATCH` ersetzt `attributes` komplett, weil der Client immer das ganze Objekt schickt.
  - Bei Filament mit `leergewicht_g` + `bruttogewicht_g` berechnet der Server `quantity`.
- `POST /:id/adjust { delta }`: in einem SQL-Statement `quantity = max(0, quantity + ?)`. Danach Filament synchronisieren und das neue Item zurückgeben.
- `POST /:id/weigh { bruttogewicht_g }`: nur bei Filament, sonst 400. Setzt Netto-Gewicht und Attribut.
- `DELETE /:id` löscht auch das Bild in R2 (ab Phase 3).

Orte, Kategorien, Export:
- `GET /api/locations` liefert eine flache Liste mit `path`, `depth`, `item_count` und `child_count`, berechnet mit rekursivem CTE.
- `GET /api/locations/:id` liefert Ort, Pfad, Unterorte und Teile; mit `?recursive=1` auch Teile aus Unterorten.
- `PATCH` auf einen Ort prüft per rekursivem CTE, dass kein Zyklus entsteht.
- `GET /api/categories` liefert die Vorlagen plus die in der DB vorhandenen Kategorien mit Anzahl.
- `GET /api/export` liefert `{ exported_at, locations, items }`.

### Tests
- Unit-Tests (Vitest 5, Projekt `unit`, Node) für `filament.ts`, `format.ts`, Suchnormalisierung und Kategorie-Vorlagen.
- API-Integrationstests mit `@cloudflare/vitest-plugin` (Projekt `api`, workerd). Vor jedem Test: `reset()`, Migrationen über `readD1Migrations` + `applyD1Migrations`, dann `db/seed.sql`.
  - Abgedeckt: CRUD, `adjust` (nie negativ), `weigh`, Suche nach „M3“ und „PETG“, `low=1`, Ort löschen mit Inhalt → 409, Zyklusschutz.
- Falls der Pool mit den aktuellen Versionen nicht läuft: Unit-Tests behalten und ein Smoke-Test-Skript mit `fetch` gegen den laufenden Dev-Server schreiben (Abweichung dem Nutzer melden).

### Abnahme Phase 1 (geprüft 2026-12-11)
- [x] `npm install` ohne Peer-Fehler und ohne Sicherheitslücken, `npm run typecheck` grün
- [x] `npm run db:reset` legt 3 Orte und 8 Teile an
- [x] `npm run dev` läuft, `GET /api/items?q=m3` liefert Schraube + Einschmelzgewinde, `?low=1` liefert Einschmelzgewinde + PLA
- [x] `POST /api/items/7/weigh {"bruttogewicht_g": 800}` ergibt 550 g
- [x] `/api/openapi.json` erreichbar (OpenAPI 3.1), `docs/API.md` mit curl-Beispielen (gegen den Dev-Server ausprobiert)
- [x] `npm run test` grün: 78 Tests (30 Unit in Node, 48 API in workerd mit lokaler D1)
- [x] Zusätzlich: `npm run build` läuft, `prettier --check` sauber

### Hinweise für Phase 2
- React, React Router, TanStack Query und Tailwind sind noch nicht installiert; `vite.config.ts` enthält
  bisher nur das Cloudflare-Plugin. `src/client/main.ts` ist ein Platzhalter und wird durch `main.tsx` ersetzt.
- `src/shared/schemas.ts` setzt die deutsche zod-Locale global; im Client einfach importieren.
  *(Überholt in Phase 2: Der Client importiert nur Typen, siehe B7.)*
- Vor `npm run db:reset` muss `npm run dev` beendet sein (Windows sperrt die SQLite-Datei).

---

## Phase 2 – Kern-UI

### Struktur `src/client/`

```
main.tsx, App.tsx (Router), index.css (Tailwind, Farbtokens, Dark Mode)
api/client.ts      fetch-Wrapper: Fehler → deutsche Meldung, 401 → /login (ab Phase 3)
api/queries.ts     useItems, useItem, useLocations, useLocation, useCategories,
                   useAdjust, useWeigh, useCreateItem, useUpdateItem, useDeleteItem, Orte-Mutations
lib/search.ts      Tokenisierung + Matching über Name, Kategorie, Ortspfad, Notizen, Attributwerte
components/        AppShell (BottomNav / Sidebar), SearchBar, FilterChips, ItemCard, AttributeChips,
                   QuantityControls, QuantitySheet, WeighSheet, FillBar, ColorSwatch, CategoryFields,
                   AttributeEditor, LocationPicker, LocationTree, BottomSheet, ConfirmDialog,
                   Toast (mit Rückgängig), EmptyState, ThemeToggle
pages/             InventoryPage, ItemDetailPage, ItemFormPage, LocationsPage, LocationDetailPage, MorePage
```

### Routen

| Route | Seite |
|---|---|
| `/` | Inventar (Liste, Suche, Filter) |
| `/item/:id` | Detail (Desktop: rechts neben der Liste, Mobile: Vollbild) |
| `/item/new`, `/item/new?duplicate=:id`, `/item/:id/edit` | Formular |
| `/locations`, `/location/:id` | Ortsbaum, Ortsdetail |
| `/more` | Theme, Export herunterladen, Etiketten, Abmelden |

### Verhalten
- **Daten:** `useItems` lädt einmal die Gesamtliste (`staleTime` 30 s, Refetch bei Fokus). Gefiltert wird im Client, das reicht für einige tausend Teile.
- **Mobile-Layout:**
  - Tab-Leiste unten: Inventar · Orte · Scannen (ab Phase 3) · Mehr
  - Suchfeld und Filter-Chips unten über der Tab-Leiste, im Daumenbereich
  - FAB „+“ unten rechts
  - Touch-Ziele ≥ 48 px
- **Desktop (`lg:`):** Seitenleiste, Liste und Detail nebeneinander (Layout-Route mit `<Outlet>`), Cards im Raster, Taste `/` fokussiert die Suche.
- **Card:** Foto bzw. Farbfeld, Name, Chips aus `summary` (z. B. `M3 · 10 mm · Edelstahl A2`), Ortspfad, große Menge, „Bald leer“-Badge, Quick-Actions.
- **Suche:** Jedes Wort muss vorkommen („m3 messing“), `m3x10` findet `M3×10`.
  - Chips: Alle / Bauteile / Filamente / Bald leer
  - Dazu Kategorie-Filter und Sortierung nach Name, zuletzt geändert, Menge
  - Zustand in der URL (`?q=&f=`), damit Zurück-Navigation ihn behält
- **Quick-Actions Bauteile:** −1, −5, +10, ✎.
  - ✎ öffnet ein Bottom-Sheet mit Zahlenfeld (`inputMode="decimal"`) und den Modi „Menge setzen“ oder „±“.
  - Optimistisch per `setQueryData`, bei Fehler Rollback und Toast.
  - Erfolgs-Toast mit „Rückgängig“ (sendet das inverse Delta), dazu `navigator.vibrate(10)`.
- **Filament:** `FillBar` in `farbe_hex` mit Prozent und Gramm. „Neu wiegen“ öffnet ein Bottom-Sheet für das Bruttogewicht, das Netto-Gewicht und den Füllstand schon beim Tippen anzeigt.
- **Detailseite:** Bild, alle Attribute, Quick-Actions, Bearbeiten, Duplizieren, Löschen (über `ConfirmDialog`), später „Etikett drucken“.
- **Formular:**
  - Umschalter Bauteil/Filament
  - Kategorie-Eingabe mit Vorschlägen (Vorlagen + vorhandene Kategorien); passende Vorlagenfelder erscheinen
  - Farb-Picker mit Hex-Feld und Schnellfarben
  - `AttributeEditor` für freie Name/Wert-Zeilen
  - `LocationPicker` mit Suche über Pfade und „Neuen Ort anlegen“
  - Buttons „Speichern“ und „Speichern & nächstes“; das Formular bleibt dabei mit gleicher Kategorie und gleichem Ort gefüllt
- **Orte:** Baum mit Anzahl. Detail zeigt Unterorte und Teile (Schalter „inkl. Unterorte“). Anlegen, umbenennen und verschieben im Bottom-Sheet, Löschen nur wenn leer.
- **Dark Mode:** System/Hell/Dunkel in `localStorage`, Klasse `dark` auf `<html>`, ohne Aufblitzen beim Laden.

### Ergänzung: Geschätzter Bestand (Wunsch vom 2026-12-11)
Kleinteile wie Schrauben werden oft nicht gezählt; wichtig ist nur, rechtzeitig zu merken, wenn sie knapp werden.
- **DB:** `migrations/0002_stock_level.sql` fügt `items.stock_level TEXT` hinzu: `NULL` = gezählt (wie bisher),
  sonst `'low' | 'medium' | 'high'` (UI: Wenig / Mittel / Viel). Nur für `part`, per CHECK erzwungen.
- **„Bald leer“:** `stock_level = 'low'` gilt als bald leer; `min_quantity` zählt nur bei gezählten Teilen.
- **API:** `stock_level` in Item, ItemCreate und ItemPatch. Setzen per `PATCH`. `adjust` auf ein geschätztes Teil → 400
  mit Hinweis. Wechsel zurück zum Zählen: `PATCH { "stock_level": null, "quantity": … }`. Bei Filament wird ein
  Füllstand ignoriert.
- **UI:** Card und Detail zeigen statt der Zahl den Füllstand; Quick-Actions sind drei Tasten Wenig/Mittel/Viel (mit
  Rückgängig). Im Formular Umschalter „Zählen | Schätzen“. Vorlagen mit `estimate: true` (Schrauben, Muttern,
  Unterlegscheiben, Einschmelzgewinde) wählen beim Anlegen „Schätzen / Mittel“ vor, bis man selbst umschaltet.
- **Sortierung „Bestand“:** bald leer zuerst, dann gezählte Teile nach Menge, dann geschätzte nach Stufe.
- Seed bleibt unverändert (8 Teile, Tests und Abnahme hängen daran).

### Abweichungen vom Plan (Phase 2)

| # | Abweichung | Grund |
|---|---|---|
| B1 | `lucide-react` zusätzlich | Einheitliche, tree-shakebare SVG-Icons statt eigener Grafiken |
| B2 | Tab „Scannen“ fehlt noch, Tab-Leiste: Inventar · Orte · Mehr | Kommt mit dem QR-Scanner in Phase 3 |
| B3 | `useLocation`/`useCategories` ohne eigene Requests | Ortsdetail (`useLocationIndex`) und Kategorien werden aus den gecachten Listen abgeleitet. Ein Cache, keine Inkonsistenzen, offline nutzbar. `GET /api/categories` und `/api/locations/:id` bleiben für Agenten |
| B4 | Geschätzter Bestand (`stock_level`, Migration 0002) | Wunsch des Nutzers, siehe Ergänzung oben |
| B5 | Toast mit „Rückgängig“ steht 8 s und pausiert bei Hover/Fokus; mehrere Taps auf dasselbe Teil werden zu einem Toast zusammengefasst | Bei 6 s lief der Toast im Test ab, bevor man „Rückgängig“ traf; `−1 −1 −1` soll mit einem Tap rückgängig sein |
| B6 | Zusätzliche Route `/item/new?location=:id` | „Teil hier anlegen“ im Ortsdetail belegt den Ort vor |
| B7 | Client importiert aus `src/shared/schemas.ts` nur Typen | zod im Client hätte das Bundle um ~100 kB vergrößert, validiert wird ohnehin im Formular (`lib/itemForm.ts`) und auf dem Server. Bundle jetzt 454 kB (140 kB gzip) |
| B8 | Suchfeld mit lokalem Zustand, URL wird nachgeführt | React Router 8 führt Navigationen als Transition aus; bei schnellem Tippen gingen sonst Zeichen verloren |
| B9 | Zusätzliche Dateien | `src/shared/stock.ts` (Bald-leer-Regel, Delta), `client/lib/` (`attributes`, `itemForm`, `locations`, `theme`, `toast`, `cn`), `client/api/useQuantityActions.ts` (Quick-Actions mit Rückgängig), Komponenten `PageHeader`, `FormField`, `ColorField`, `LocationSheet`, `QueryState`, `StockLevel`, `ItemThumb`; Unit-Tests für die Client-Logik in `test/unit/client/` |
| B10 | Formular: Typwechsel Filament → Bauteil verwirft unveränderte Filament-Standardwerte | Sonst landen Durchmesser 1,75 und Nenngewicht 1000 als freie Attribute im Bauteil |

### Abnahme Phase 2 (geprüft 2026-12-11)
- [x] Alle Seeds sichtbar, Suche „M3“ und „PETG“ treffen, Chips funktionieren (auch „m3 messing“, „m3x10“, Kategorie- und Sortierfilter)
- [x] Quick-Actions ändern die Menge sofort und bleiben nach Reload erhalten; Rückgängig funktioniert (auch zusammengefasst)
- [x] „Neu wiegen“ bei PLA mit 500 g → 270 g, Balken passt sich an (27 %)
- [x] Neues Teil „Schrauben“ zeigt die Schrauben-Felder; Filament zeigt Farbe und Gewichte; freie Attribute werden gespeichert („Schlüsselweite (mm)“ → `schluesselweite_mm: 2.5`)
- [x] Bedienbar bei 360 px Breite (Headless-Chrome mit Touch-Emulation) und am Desktop ab 1280 px, hell und dunkel: kein horizontaler Überlauf, Touch-Ziele ≥ 48 px (Checkbox über ihr Label), keine Konsolenfehler
- [x] Orte: anlegen, Unterort, umbenennen, verschieben (ohne Zyklen), Löschen nur wenn leer
- [x] Geschätzter Bestand: Schrauben starten mit „Schätzen / Mittel“, „Wenig“ zählt als bald leer, Rückgängig stellt die Stufe wieder her
- [x] `npm run typecheck` und `npm run test` grün: 158 Tests (102 Unit in Node, 56 API in workerd)
- [x] Zusätzlich: `npm run build` ohne Warnung, `prettier --check` sauber

### Hinweise für Phase 3
- `api/client.ts` leitet bei 401 noch nicht auf `/login` um.
- Tab „Scannen“ in `AppShell` (BottomNav und Sidebar) ergänzen.
- QR-Scanner (`zxing-wasm`) per `lazy()`-Route laden, damit das Haupt-Bundle klein bleibt.
- Startet der Dev-Server sich selbst neu (z. B. nach Änderungen an `wrangler.jsonc` oder `.dev.vars`), können
  Anfragen an `/node_modules/.vite/deps/…` hängen bleiben. Dann den Dev-Server beenden und neu starten.

---

## Phase 3 – PWA & Extras

### Bilder
- **Komprimierung:** `src/client/lib/image.ts`
  - `createImageBitmap(file, { imageOrientation: 'from-image' })`, auf maximal 800 px Breite skalieren
  - `canvas.toBlob('image/webp', q)` mit q = 0.8 → 0.4, bis die Datei unter 100 KB ist
  - Fallback JPEG, falls WebP nicht unterstützt wird
- **`ImagePicker`:** zwei Buttons, „Kamera“ (`capture="environment"`) und „Galerie“
- **Worker:**
  - `PUT /api/items/:id/image`: Content-Type prüfen, maximal 300 KB. Speichert nach `items/{id}/{uuid}.webp`, setzt `image_key` und löscht das alte Objekt.
  - `GET /api/images/*`: Auslieferung mit `Cache-Control: private, max-age=31536000, immutable`.

### QR-Scanner `/scan`
- Kamera per `getUserMedia({ video: { facingMode: 'environment' } })`, Erkennung mit `barcode-detector`.
  - Der `zxing-wasm`-Fallback wird lokal ausgeliefert (über `?url`-Import bzw. `locateFile`), nicht vom CDN.
- Taschenlampen-Schalter, falls `torch` unterstützt wird.
- Erkannte Texte mit `new URL()` parsen. Passt der Pfad auf `^/(item|location)/(\d+)$`, wird die Route geöffnet (Host egal). Sonst wird der Text angezeigt.
- Fallback: ID von Hand eingeben, mit Auswahl Teil oder Ort.

### Etiketten `/print-labels`
- **Auswahl:** über Suche und Filter mit Mehrfachauswahl, außerdem direkt von Detailseite oder Ort (`?items=1,2,3&locations=2`).
- **Formate:**
  - A4-Bogen 3×8 à 70×37 mm; Startposition wählbar, damit angebrochene Bögen nutzbar bleiben
  - Labeldrucker 62×29 mm
  - Mini 30×15 mm (nur QR und `#ID`)
- **Inhalt:** QR als SVG (`qrcode`, Fehlerkorrektur M), Name, wichtigste Attribute, `#ID`.
- **Druck:** `@page`-CSS in mm, ausgelöst mit dem Button „Drucken / Als PDF speichern“ (`window.print()`).
- **QR-Inhalt:** `${PUBLIC_BASE_URL || location.origin}/item/:id` (bzw. `/location/:id`). Hinweis anzeigen, wenn die Basis `localhost` ist.

### Login & Zugriffsschutz
- `migrations/0002_login_attempts.sql`: `login_attempts(ip TEXT PRIMARY KEY, failures INTEGER, window_start TEXT)`.
- **Middleware für `/api/*`** (außer `/api/auth/login` und `/api/auth/me`):
  1. `AUTH_DISABLED=true` → durchlassen (nur lokal).
  2. `APP_PASSWORD` fehlt → 503 „APP_PASSWORD ist nicht gesetzt“ (fail closed).
  3. `Authorization: Bearer` gleich `API_TOKEN` (zeitkonstant verglichen) → durchlassen.
  4. Gültiges Session-Cookie → durchlassen.
  5. Sonst 401.
- **Session-Cookie:** `inv_session = base64url(payload).base64url(HMAC-SHA256)` mit Payload `{ iat, exp }` und 180 Tagen Laufzeit, gleitend verlängert (siehe C8).
  - Schlüssel aus `APP_PASSWORD` abgeleitet (HKDF/SHA-256)
  - Flags: `HttpOnly; Secure; SameSite=Lax; Path=/`
- **Login:** Passwort und `APP_PASSWORD` werden erst gehasht und dann zeitkonstant verglichen. Nach 5 Fehlversuchen in 15 Minuten pro IP (`CF-Connecting-IP`) → 429.
- **CSRF:** Hono-`csrf()`-Middleware für alles, was schreibt.
- **Client:**
  - Seite `/login` mit großem Zahlenfeld, das auch Passwörter erlaubt
  - Bei 401 leitet die App auf `/login` weiter und kehrt danach zurück
  - Beim Abmelden Query-Cache und SW-Caches leeren

### PWA
- **`vite-plugin-pwa` (`generateSW`, `registerType: 'prompt'`):**
  - Manifest auf Deutsch: Name „Werkstatt-Inventar“, `display: standalone`, Theme-Farben für hell und dunkel
  - Shortcuts „Scannen“ (`/scan`) und „Neues Teil“ (`/item/new`)
- **Icons:** aus `public/icon.svg` mit `@vite-pwa/assets-generator` erzeugen (Preset minimal-2023, inkl. maskable).
- **Workbox:**
  - Precache für die App-Shell; `navigateFallback: '/index.html'` mit `navigateFallbackDenylist: [/^\/api\//]`
  - `GET /api/(items|locations|categories)` → NetworkFirst (Timeout 3 s, nur Status 200 cachen)
  - `/api/images/*` → CacheFirst (500 Einträge, 60 Tage)
  - `zxing`-WASM als Runtime-Cache, nicht im Precache
- **UI:**
  - `UpdatePrompt` zeigt „Neue Version verfügbar – Neu laden“.
  - `OfflineBanner` erscheint offline; Schreib-Buttons sind dann deaktiviert und erklären, warum.
- **Prüfen:** Läuft `vite-plugin-pwa` zusammen mit `@cloudflare/vite-plugin`? Im Build muss der Service Worker in der Client-Ausgabe landen. Falls nicht, auf `injectManifest` oder einen eigenen Build-Schritt ausweichen.

### Handy-Test & Deploy
- Die Kamera braucht HTTPS. Für den Handy-Test vor dem Deploy: Quick Tunnel mit `npx cloudflared tunnel --url http://localhost:5173`, dazu in Vite `server.allowedHosts: ['.trycloudflare.com']`.
- `docs/DEPLOY.md`:
  1. `wrangler login`
  2. `wrangler d1 create inventory`, dann `database_id` eintragen
  3. `wrangler r2 bucket create inventory-images`
  4. `wrangler secret put APP_PASSWORD` und `API_TOKEN`
  5. `wrangler d1 migrations apply inventory --remote`
  6. `npm run deploy`
  7. Optional eigene Domain, PWA auf Android installieren

### Ergänzung: Kategorien verwalten, Spulen-Leergewichte (Wunsch vom 2026-12-11)

Vor dem ersten echten Einsatz soll man Kategorien selbst anlegen und ändern können, samt der Felder, die
beim Anlegen eines Teils erscheinen. Beim Filament soll das Leergewicht der Spule je Hersteller
vorgeschlagen werden.

- **Tabelle `categories`** (Migration `0004_categories.sql`):
  - Spalten `id, name (UNIQUE, NOCASE), item_type, unit, estimate, fields JSON, summary JSON, created_at,
    updated_at`.
  - Die Migration übernimmt die bisherigen Vorlagen (Schrauben … Sonstiges) und alle Kategorien, die Teile
    schon benutzen.
  - Teile verweisen weiter über den Namen (`items.category`).
- **API:**
  - `GET/POST /api/categories`, `PATCH/DELETE /api/categories/:id`. Die Liste hat die Form
    `{ categories: [...] }` mit `item_count`.
  - Umbenennen ändert die Kategorie aller betroffenen Teile.
  - Löschen verschiebt deren Teile nach „Sonstiges“ (Filament nach „Filament“); ihre Werte bleiben als
    freie Attribute erhalten.
  - Speichert man ein Teil mit einer unbekannten Kategorie, wird sie ohne Felder angelegt. Ein bekannter
    Name wird auf die gespeicherte Schreibweise gebracht.
- **Feste Teile:**
  - „Filament“ und „Sonstiges“ lassen sich weder umbenennen noch löschen; ihre Felder sind änderbar.
  - Jede Filament-Kategorie hat die Gewichtsfelder Nenn-, Leer- und Bruttogewicht fest eingebaut. Sie
    stehen im Code (`FILAMENT_WEIGHT_FIELDS`), nicht in der DB.
- **UI:**
  - Mehr › Kategorien (`/categories`): Liste mit Anzahl Teile und Feldern.
  - Formular `/categories/new` bzw. `/categories/:id`: Name, Art (nur beim Anlegen), Standardeinheit,
    „standardmäßig schätzen“, Felder.
  - Ein Feld hat Bezeichnung, Typ (Text/Zahl/Auswahl/Farbe), Einheit, Auswahlwerte, Vorbelegung und „auf
    der Karte zeigen“ (max. 4). Felder lassen sich verschieben und entfernen.
  - Der Schlüssel wird aus Bezeichnung und Einheit gebildet (`Länge` + mm → `laenge_mm`). Bei bestehenden
    Feldern bleibt er fest, damit vorhandene Werte zugeordnet bleiben.
  - Eigener Chunk per `React.lazy`.
- **Spulen-Leergewichte:**
  - Liste des Nutzers in `src/shared/spools.ts` (Schätzwerte; Varianten wie Karton/Kunststoff getrennt).
  - Im Filament-Formular steht „Eigenschaften“ vor „Gewicht“.
  - Das Herstellerfeld ist eine Auswahlliste mit Freitext. Die Liste enthält die Hersteller aus
    `spools.ts` und die schon benutzten Werte.
  - Eindeutiger Treffer: Das Leergewicht wird vorbelegt, solange es nicht von Hand geändert wurde.
    Mehrere Spulenarten: Auswahl als Chips.
  - Andere Textfelder bieten ebenfalls bereits benutzte Werte derselben Kategorie zur Auswahl an.
- **Abnahme (lokal ✔ 2026-12-11)**, Headless-Chrome 360 px und 1280 px gegen den Dev-Server:
  - Mehr › Kategorien listet den Startbestand nach Art.
  - „Kabel“ mit Einheit m, Zahlenfeld mit mm und Auswahlfeld anlegen → Keys `querschnitt_mm`, `farbe`.
    Im Teile-Formular erscheinen beide Felder, die Einheit m und die Auswahl-Chips.
  - Umbenennen „Lager“ → „Kugellager“ ändert Teil #6 mit. Löschen fragt nach.
  - „Filament“: Name gesperrt, kein Löschen.
  - Filament-Formular: „Eigenschaften“ vor „Gewicht“. Die Hersteller-Liste (24 Einträge) filtert beim
    Tippen und ist per Pfeiltaste und Enter bedienbar, ohne abzuschicken.
  - „Bambu Lab“ → Leergewicht 256 g; „Inland“ → drei Spulen-Chips direkt unter dem Leergewicht,
    „Karton“ → 142 g.
  - Kein Überlauf, keine Touch-Ziele unter 40 px (außer dem unsichtbaren Farbfeld aus Phase 2 in seiner
    48-px-Fläche), Konsole ohne Fehler.
  - `npm run typecheck`, `npm run test` (240 Tests), `npm run build` und `prettier --check` grün.

### Abweichungen vom Plan (Phase 3)

| # | Abweichung | Grund |
|---|---|---|
| C1 | Migration heißt `0003_login_attempts.sql` | `0002` ist seit Phase 2 der geschätzte Bestand |
| C2 | `barcode-detector` 3.2.5 statt 3.2.6, damit `zxing-wasm` 3.1.8 statt 3.1.9 | 3.2.6 und 3.1.9 erschienen erst in der Nacht zum 2026-12-11. Lieferketten-Vorsicht: lieber die seit Wochen verbreiteten Versionen |
| C3 | `npm audit` meldet 4 mittlere Lücken in `glob`/`minimatch` unter `workbox-build` | Nur Build-Werkzeug, verarbeitet ausschließlich unsere eigenen Muster; die Behebung bräuchte einen Major-Sprung von `glob` (11 → 15) innerhalb von `workbox-build`. Bewusst akzeptiert, bei neuem `vite-plugin-pwa` erneut prüfen |
| C4 | CSRF-Prüfung nur für Anfragen mit Session-Cookie | Hono stuft Anfragen ohne `Content-Type` als `text/plain` ein; `DELETE` per curl mit Bearer-Token würde sonst mit 403 scheitern. Bearer-Header sendet kein Browser automatisch |
| C5 | `GET /api/auth/me` liefert zusätzlich `password_configured` und `public_base_url` | Die Login-Seite kann „Server nicht eingerichtet“ anzeigen, und die Etiketten brauchen die Worker-Variable `PUBLIC_BASE_URL` ohne extra Request |
| C6 | Bilder: `image/webp` oder `image/jpeg`, Dateiendung passend; `PUT`/`DELETE …/image` antworten mit dem Teil | Der JPEG-Fallback der Komprimierung braucht die Gegenstelle; der Client aktualisiert so direkt seinen Cache |
| C7 | `cloudflared` nicht als devDependency installiert | Sein Install-Skript lädt ein Binary nach, und ein Quick-Tunnel macht den Dev-Server (lokal ohne Login) öffentlich erreichbar. Nur nach ausdrücklicher Zustimmung des Nutzers starten |
| C8 | Gleitende Session: älter als 1 Tag → neues Cookie mit vollen 180 Tagen | Wunsch des Nutzers (2026-12-11): auf eigenem PC und Android-Handy nicht ständig anmelden. Jedes eigene Gerät meldet sich einmal an und bleibt angemeldet, solange es mindestens alle 180 Tage benutzt wird; fremde Geräte brauchen das Passwort. Geräteerkennung per IP wäre unzuverlässig (Mobilfunk, wechselnde Adressen). Alle Geräte abmelden: `APP_PASSWORD` ändern |
| C9 | `wrangler.jsonc`: `secrets.required = ["APP_PASSWORD", "API_TOKEN"]`, `AUTH_DISABLED` als Variable (Standard leer) | Korrigiert A4: Mit `secrets` in der Konfiguration lädt Wrangler aus `.dev.vars` nur dort deklarierte Namen – bei leerer Liste kam `AUTH_DISABLED=true` nie im Worker an. Jetzt entstehen die Typen reproduzierbar aus der Konfiguration, `.dev.vars` überschreibt `AUTH_DISABLED` lokal, und `wrangler deploy` prüft, dass beide Secrets gesetzt sind. `src/worker/env.ts` typisiert nichts mehr von Hand |
| C10 | Foto auch im Formular: wird beim Auswählen verkleinert und nach dem Speichern hochgeladen | Beim Anlegen am Handy ist das der natürliche Moment fürs Foto; ein neues Teil hat vor dem Speichern noch keine ID. Auf der Detailseite (Tipp aufs Vorschaubild) wird sofort hochgeladen |
| C11 | Icons einmalig mit `npm run pwa-assets` erzeugt und eingecheckt, nicht bei jedem Build | Der Build braucht so kein `sharp`; die Icons ändern sich selten |
| C12 | TanStack Query: Abfragen `networkMode: 'offlineFirst'`, Mutationen `'always'` | Abfragen erreichen offline den Service-Worker-Cache; Schreibzugriffe scheitern offline sofort (Rollback + Toast) statt still in einer Warteschlange zu warten. Zusätzlich sind die Schreib-Knöpfe offline gesperrt |
| C13 | Scanner und Etiketten per `React.lazy` + `Suspense` statt Router-`lazy` | Router-`lazy` warnt beim direkten Aufruf (fehlendes `HydrateFallback`) und blendet die AppShell aus |
| C14 | Zusätzliche Dateien | Worker: `lib/session.ts` (Token, WebCrypto), `lib/auth.ts` (Middleware), `services/auth.ts` (Login-Sperre), `routes/auth.ts`, `routes/images.ts`; geteilt: `shared/images.ts`; Client: `lib/image.ts`, `lib/scan.ts`, `lib/labels.ts`, `lib/online.ts`, `ImagePicker`, `PhotoSheet`, `AppBanners` (Update/Offline), Seiten `LoginPage`, `ScanPage`, `LabelsPage`; `pwa-assets.config.ts`, `public/` (Icons); Tests `test/api/auth.test.ts`, `test/api/images.test.ts`, `test/unit/client/scan-labels.test.ts` |
| C15 | Kategorien in D1 (Tabelle `categories`, Migration 0004) statt als Vorlagen in `src/shared/categories.ts`; `GET /api/categories` liefert `{ categories: [...] }` statt `{ templates, categories }` | Wunsch des Nutzers: Kategorien samt Feldern selbst anlegen und ändern. `categories.ts` enthält nur noch Konstanten und die Logik (Index, Vorlage für ein Teil, Prüfung). Der Client lädt die Kategorien als eigene Abfrage (offline aus dem Cache `api-data`); B3 gilt weiter für die Anzahl Teile je Kategorie |
| C16 | Filament-Gewichtsfelder fest im Code, „Filament“ und „Sonstiges“ nicht umbenenn- oder löschbar | Filament-Rechnung, Standardwerte und die Kategorie neuer bzw. verwaister Teile hängen an diesen Namen und Keys |
| C17 | Spulen-Leergewichte je Hersteller, Herstellerfeld als Auswahlliste mit Freitext, im Filament-Formular „Eigenschaften“ vor „Gewicht“ | Wunsch des Nutzers: erst Hersteller wählen, dann ist das Leergewicht vorbelegt. Neue Komponente `Combobox` statt `<datalist>` (hakelt am Handy) |

### Abnahme Phase 3 (Stand 2026-12-11)

Lokal geprüft mit Headless-Chrome (Handy-Emulation 360 px, Fake-Kamera) gegen Dev-Server und Produktions-Build
(`vite preview` mit Anmeldung). Was ein echtes Handy, einen echten Drucker oder die öffentliche Adresse
braucht, ist mit **offen** markiert und folgt nach dem Deploy (siehe docs/DEPLOY.md).

- [ ] Foto vom Handy erscheint unter 100 KB in R2 und in der Liste
  - lokal ✔: 3000 × 2000-Foto → WebP 800 × 533, 72 KB in R2, sichtbar in Liste und Detail; Ersetzen löscht das alte Objekt; Foto beim Anlegen im Formular ✔
  - **offen:** Foto mit der echten Handykamera
- [ ] QR-Scan eines gedruckten Etiketts öffnet das Teil (in der App und mit der normalen Kamera-App)
  - lokal ✔: Fake-Kamera zeigt QR für `/item/3` → App öffnet Teil #3; zxing-WASM von eigener Origin; ohne Kamera Hinweis + Eingabe der Nummer
  - **offen:** gedrucktes Etikett, normale Kamera-App (braucht die öffentliche Adresse in den QR-Codes)
- [x] Etiketten-PDF für A4 und 62×29 mm sauber ausgerichtet: PDF-Seiten 210 × 297, 62 × 29 und 30 × 15 mm (±0,2 mm Rundung von Chrome), Raster 3 × 8 à 70 × 37 mm ab 0,5 mm oben, Startfeld verschiebt auf Folgeseite. **Offen:** Probedruck auf einem echten Bogen
- [x] Ohne Login 401; falsche PIN 5× → 429 (`Retry-After: 900`); Bearer-Token funktioniert mit curl (auch gegen den Produktions-Build)
- [ ] App auf Android installierbar, Liste und Details offline lesbar, Update-Hinweis erscheint nach neuem Deploy
  - lokal ✔: Manifest + Service Worker, Precache 16 Einträge ohne WASM; bei gestopptem Server und offline: Liste (9 Teile), Details und Foto aus dem Cache, Offline-Banner, Schreib-Knöpfe gesperrt; geänderter `sw.js` → „Neue Version verfügbar“ → „Neu laden“ aktiviert ihn; Abmelden leert Cookie und API-Caches
  - **offen:** Installation auf dem Android-Handy (braucht HTTPS-Deploy)
- [x] `npm run typecheck`, `npm run test`, `npm run build` grün

---

## Nach dem MVP (Ideen, nicht eingeplant)
- MCP-Endpunkt `/mcp` im Worker (Bearer-Token) mit Tools wie `search_items`, `get_item`, `adjust_quantity`, `weigh_filament`, `create_item`, `list_locations`. Die Tools rufen die Services direkt auf.
- Bewegungshistorie pro Teil (Tabelle `stock_movements`)
- CSV-/JSON-Import (Gegenstück zu `/api/export`)
- Projekte und Stücklisten: „Was fehlt mir für Projekt X?“
- Bilder auch für Lagerorte
- Native Hülle (Trusted Web Activity) für den Play Store

## Risiken und offene Prüfpunkte
- ~~Versionen und Peer-Abhängigkeiten, besonders Vitest 4 vs. 5 und TypeScript 7~~ → geklärt in Phase 1
  (Vitest 5 + `@cloudflare/vitest-plugin`, TypeScript 7 läuft)
- Zusammenspiel von `vite-plugin-pwa` und `@cloudflare/vite-plugin` (1.72) beim Build
- Umstieg `@cloudflare/vite-plugin` 2.x / `cloudflare.config.ts` / `cf`-CLI (Abweichung A1)
- ~~`database_id`-Platzhalter~~ → lokal geprüft, läuft. Achtung: Die lokale DB-Datei hängt an der
  `database_id`. Nach dem Eintragen der echten ID ist die lokale DB leer, dann `npm run db:reset`.
- `compatibility_date` darf nicht neuer sein als die workerd-Version des Vite-Plugins (aktuell 1.20261201)
- Secure-Cookie auf `http://localhost`: Chrome erlaubt es; andere Browser im Dev notfalls mit `AUTH_DISABLED`
