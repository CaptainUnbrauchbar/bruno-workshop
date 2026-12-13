# API – Werkstatt-Inventar

REST-API des Workers unter `/api/*`. Die maschinenlesbare Beschreibung (OpenAPI 3.1) liefert
`GET /api/openapi.json`. Dieses Dokument erklärt das Verhalten und zeigt Beispiele.

## Grundlagen

- **Basis-URL lokal:** `http://localhost:5173` (`npm run dev`). In Produktion die Worker-Domain.
- **Format:** JSON in snake_case, Feldnamen wie die DB-Spalten. Requests mit Body brauchen
  `Content-Type: application/json`, sonst kommt 415.
- **Zeitstempel:** ISO-8601 UTC ohne Millisekunden, z. B. `2026-12-11T14:03:00Z`.
- **Listen:** `{ "items": [...] }` bzw. `{ "locations": [...] }`. Einzelobjekte kommen direkt.
- **IDs** werden nie wiederverwendet. Gedruckte QR-Etiketten zeigen also nie auf ein anderes Teil.
- **Anmeldung:** Skripte und Agenten schicken `Authorization: Bearer $INV_TOKEN` (API-Token aus der App, siehe
  [API-Tokens](#api-tokens)), die App nutzt ein Session-Cookie (siehe [Anmeldung](#anmeldung)). Eine Anleitung
  für KI-Agenten steht in [AGENT.md](AGENT.md). Lokal mit `AUTH_DISABLED=true` in `.dev.vars` braucht es
  nichts davon. Ohne `APP_PASSWORD` und `SESSION_SECRET` verweigert die API jeden Zugriff (503).

### Fehler

Alle Fehler haben dieselbe Form. Maschinen werten `code` aus; `message` ist für Menschen und steht in der Sprache
aus dem Header `Accept-Language` (`en` oder `de`, Gewichtung mit `q` wird beachtet). Ohne passenden Header gilt die
Standardsprache der Instanz (`language` in `app.config.ts`, Standard Englisch):

```json
{ "error": { "code": "not_found", "message": "Item #999 not found." } }
```

Mit `Accept-Language: de`: `"message": "Teil #999 wurde nicht gefunden."`.

Bei `validation_error` gibt es zusätzlich `details` mit den betroffenen Feldern:

```json
{
  "error": {
    "code": "validation_error",
    "message": "Invalid input – name: Name must not be empty",
    "details": [{ "path": "name", "message": "Name must not be empty" }]
  }
}
```

| Code | Status | Wann |
|---|---|---|
| `validation_error` | 400 / 413 / 415 | Ungültige Felder, kaputtes JSON, falscher Content-Type, `weigh` bei Nicht-Filament, Bild zu groß |
| `unauthorized` | 401 | Nicht angemeldet, Session abgelaufen, falsches Token oder Passwort |
| `forbidden` | 403 | Schreibende Anfrage mit Cookie von fremder Herkunft (CSRF-Schutz); Tokens verwalten, Passwort oder Sprache ändern per API-Token |
| `not_found` | 404 | Teil/Ort/Bild existiert nicht, unbekannter API-Pfad |
| `conflict` | 409 | Ort löschen, der nicht leer ist; Ort in eigenen Unterort verschieben |
| `rate_limited` | 429 | Zu viele Fehlversuche beim Passwort in 15 Minuten (5 je Adresse, 20 insgesamt), mit `Retry-After` |
| `internal` | 500 | Unerwarteter Fehler, Details im Worker-Log |
| `not_configured` | 503 | `APP_PASSWORD` oder `SESSION_SECRET` fehlt, oder `SESSION_SECRET` hat weniger als 32 Zeichen (fail closed) |

### Hinweis für Windows / PowerShell

In Windows PowerShell ist `curl` ein Alias für `Invoke-WebRequest`. Dort `curl.exe` schreiben. JSON im
Body am einfachsten in einfache Anführungszeichen setzen und innere `"` verdoppeln, oder Git Bash nutzen.
Die Beispiele unten sind für Bash geschrieben.

```bash
B=http://localhost:5173
J='Content-Type: application/json'
# Remote zusätzlich bei jedem Aufruf:  -H "Authorization: Bearer $INV_TOKEN"
```

---

## Teile

### Objekt `Item`

```json
{
  "id": 7,
  "item_type": "filament",
  "name": "PETG Schwarz",
  "category": "Filament",
  "location_id": 3,
  "quantity": 930,
  "min_quantity": 200,
  "stock_level": null,
  "unit": "g",
  "price": 22.99,
  "image_key": null,
  "notes": null,
  "attributes": {
    "material": "PETG", "hersteller": "eSUN", "farbe_name": "Schwarz", "farbe_hex": "#1A1A1A",
    "durchmesser_mm": 1.75, "nenngewicht_g": 1000, "leergewicht_g": 250, "bruttogewicht_g": 1180,
    "temp_duese": 240, "temp_bett": 80
  },
  "created_at": "2026-12-11T03:00:25Z",
  "updated_at": "2026-12-11T03:00:25Z",
  "location_path": "Filament-Trockenbox",
  "is_low": false
}
```

- `item_type`: `part` (Bauteil) oder `filament`.
- `attributes`: flaches Objekt mit Werten vom Typ `string | number | boolean`. Keys: Kleinbuchstaben,
  Ziffern und `_`, Beginn mit Buchstabe, Einheit als Suffix (`laenge_mm`). Höchstens 50 Einträge.
- `location_path`: Pfad des Lagerorts (`Regal › Kiste`), `null` ohne Ort.
- `stock_level`: `null` = gezählter Bestand (Normalfall). Für Kleinteile, die man nicht zählt, ein geschätzter
  Füllstand `low` | `medium` | `high` (UI: Wenig / Mittel / Viel). Nur bei `part`; `quantity` hat dann keine
  Bedeutung.
- `is_low` („bald leer“): bei geschätztem Bestand `stock_level = low`, sonst `min_quantity` gesetzt und
  `quantity <= min_quantity`.
- `price`: Kaufpreis in Euro, `null` = unbekannt. Bei `part` je Einheit (`unit`, z. B. je Stk oder je m), bei
  `filament` für die ganze Spule; Bezug ist dann das Attribut `nenngewicht_g` (Filament laut Kauf, z. B. 750).
  Höchstens 4 Nachkommastellen (der Server rundet), nie negativ. Preis je kg und Wert des Bestands rechnet
  die App aus (`src/shared/price.ts`), die API liefert sie nicht.

### `GET /api/items` – auflisten und suchen

| Parameter | Bedeutung |
|---|---|
| `q` | Suchbegriffe. Jedes Wort muss vorkommen, in Name, Kategorie, Notizen, Ortspfad oder einem Attribut**wert** (nicht im Key). Groß-/Kleinschreibung egal, `×` = `x`, `1,75` = `1.75`. |
| `type` | `part` oder `filament` |
| `category` | Kategorie (Groß-/Kleinschreibung egal) |
| `location_id` | Nur Teile direkt an diesem Ort (für Unterorte: `GET /api/locations/:id?recursive=1`) |
| `low` | `1` = nur „bald leer“ |

```bash
curl "$B/api/items?q=m3"                     # Schraube M3×10 + Einschmelzgewinde M3
curl "$B/api/items?q=m3%20messing"           # nur das Einschmelzgewinde
curl "$B/api/items?low=1"                    # alles, was nachbestellt werden sollte
curl "$B/api/items?type=filament"
```

### `GET /api/items/:id`

```bash
curl "$B/api/items/7"
```

### `POST /api/items` – anlegen (201)

Pflicht ist nur `name`, bei Filament nicht einmal der (siehe unten). Standardwerte: `item_type` = `part`, `category` = `Sonstiges`, `quantity` = 0,
`attributes` = `{}`. `unit` kommt aus der Kategorie, sonst aus der Sprache der Anfrage (`pcs` bzw. `Stk`, siehe
[Fehler](#fehler)). Filament hat immer `g`.
Eine unbekannte Kategorie wird ohne Felder angelegt. Ein bekannter Name wird auf die gespeicherte
Schreibweise gebracht (`schrauben` → `Schrauben`). Das gilt auch für `PATCH`.
Für Kleinteile, die nicht gezählt werden, `"stock_level": "medium"` (bzw. `low`/`high`) statt `quantity` schicken.

```bash
curl -X POST "$B/api/items" -H "$J" -d '{
  "name": "Sechskantmutter M3",
  "category": "Muttern",
  "location_id": 2,
  "quantity": 100,
  "min_quantity": 20,
  "price": 0.04,
  "attributes": { "gewinde": "M3", "form": "Sechskant", "material": "Edelstahl A2" }
}'
```

Filament: Sind `leergewicht_g` und `bruttogewicht_g` angegeben, berechnet der Server `quantity`. Ohne `name`
baut er den Namen aus `material`, `zusatz` und `farbe_name` (leere fallen weg), z. B. „PLA Basic Weiß“ oder
„PLA Matte Schwarz“. Ergibt sich so kein Name (oder fehlt er bei einem Bauteil): 400 mit `path: "name"`.
`PATCH` benennt nie selbst um.

```bash
curl -X POST "$B/api/items" -H "$J" -d '{
  "item_type": "filament",
  "category": "Filament",
  "location_id": 3,
  "min_quantity": 200,
  "price": 19.99,
  "attributes": { "material": "PLA", "zusatz": "Basic", "farbe_name": "Weiß",
                  "nenngewicht_g": 750, "leergewicht_g": 200, "bruttogewicht_g": 900 }
}'
# → name: "PLA Basic Weiß", quantity: 700, unit: "g"; Spule mit 750 g für 19,99 € = 26,65 €/kg
```

### `PATCH /api/items/:id` – bearbeiten

Nur mitgeschickte Felder ändern sich. **`attributes` wird komplett ersetzt**, also immer das ganze Objekt
schicken. `null` löscht `location_id`, `min_quantity`, `price` oder `notes`.

```bash
curl -X PATCH "$B/api/items/1" -H "$J" -d '{ "min_quantity": 100, "notes": "Fach B2" }'
```

Geschätzter Bestand: Füllstand setzen bzw. wieder auf Zählen umstellen (bei Filament wird `stock_level`
ignoriert und bleibt `null`):

```bash
curl -X PATCH "$B/api/items/1" -H "$J" -d '{ "stock_level": "low" }'                     # Schrauben werden knapp
curl -X PATCH "$B/api/items/1" -H "$J" -d '{ "stock_level": null, "quantity": 180 }'     # wieder zählen
```

Mengen besser über `adjust` bzw. `weigh` ändern. Bei Filament gilt im PATCH: Ein geändertes
`bruttogewicht_g` (oder `leergewicht_g`) bestimmt die Menge. Eine ausdrücklich gesetzte `quantity` gewinnt
nur, wenn das Bruttogewicht gleich bleibt.

### `DELETE /api/items/:id` – löschen (204)

Löscht auch das Bild in R2.

```bash
curl -X DELETE "$B/api/items/9"
```

### `POST /api/items/:id/adjust` – Menge ändern

`delta` positiv = Zugang, negativ = Entnahme. Läuft atomar in einem SQL-Statement; die Menge wird nie
negativ. Bei Filament wird `bruttogewicht_g` mitgeführt (`= leergewicht_g + quantity`). Bei geschätztem
Bestand (`stock_level` gesetzt) gibt es 400 `validation_error` mit Hinweis auf `PATCH { "stock_level": … }`.

```bash
curl -X POST "$B/api/items/1/adjust" -H "$J" -d '{ "delta": -5 }'    # 5 Schrauben entnommen
curl -X POST "$B/api/items/3/adjust" -H "$J" -d '{ "delta": 20 }'    # 20 Magnete nachgekauft
```

### `POST /api/items/:id/weigh` – Filament-Spule wiegen

Setzt `quantity = max(0, bruttogewicht_g − leergewicht_g)` und speichert das Bruttogewicht. Nur für
Filament mit hinterlegtem `leergewicht_g`, sonst 400.

```bash
curl -X POST "$B/api/items/7/weigh" -H "$J" -d '{ "bruttogewicht_g": 800 }'
# → quantity: 550
```

---

## Lagerorte

### Objekt `Location`

```json
{
  "id": 2,
  "name": "Sortimentskasten Schrauben",
  "parent_id": 1,
  "notes": "Fächer A1–D6",
  "created_at": "2026-12-11T03:00:25Z",
  "path": "Werkstattregal › Sortimentskasten Schrauben",
  "depth": 1,
  "item_count": 3,
  "child_count": 0
}
```

`item_count` und `child_count` zählen nur direkte Teile bzw. direkte Unterorte.

### `GET /api/locations`

Flache Liste in Baumreihenfolge: Eltern vor Kindern, Geschwister alphabetisch. Mit `depth` lässt sich
der Baum einrücken.

```bash
curl "$B/api/locations"
```

### `GET /api/locations/:id`

Ort mit `children` (direkte Unterorte) und `items`. Mit `?recursive=1` kommen auch Teile aus allen
Unterorten mit.

```bash
curl "$B/api/locations/1?recursive=1"
```

### `POST /api/locations` – anlegen (201)

```bash
curl -X POST "$B/api/locations" -H "$J" -d '{ "name": "Kiste Elektronik", "parent_id": 1 }'
```

### `PATCH /api/locations/:id` – umbenennen oder verschieben

`parent_id: null` macht den Ort zur Wurzel. Ein Ort kann nicht in sich selbst oder einen seiner
Unterorte verschoben werden (409).

```bash
curl -X PATCH "$B/api/locations/2" -H "$J" -d '{ "parent_id": 3 }'
```

### `DELETE /api/locations/:id` – löschen (204)

Nur, wenn der Ort weder Unterorte noch Teile enthält, sonst 409.

```bash
curl -X DELETE "$B/api/locations/4"
```

---

## Bilder

Fotos liegen in R2 unter `items/{id}/{uuid}.webp` (bzw. `.jpg`) und werden nur über den Worker ausgeliefert.
Die App verkleinert sie vorher auf 800 px Breite und < 100 KB.

### `PUT /api/items/:id/image` – Foto hochladen oder ersetzen

Body ist das Bild selbst (`image/webp` oder `image/jpeg`, höchstens 300 KB). Antwort: das Teil mit neuem
`image_key`. Ein vorhandenes Foto wird gelöscht.

```bash
curl -X PUT "$B/api/items/1/image" -H "Content-Type: image/webp" --data-binary @foto.webp
```

Fehler: 415 (anderer Typ), 413 (zu groß), 400 (leer oder Inhalt passt nicht zum Typ), 404 (Teil fehlt).

### `DELETE /api/items/:id/image` – Foto entfernen

Antwort: das Teil mit `image_key: null`.

### `GET /api/images/:key`

`key` ist der `image_key` des Teils. Antwort mit `Cache-Control: private, max-age=31536000, immutable`
(der Key ändert sich bei jedem neuen Foto).

```bash
curl -o foto.webp "$B/api/images/items/1/0b8f6c1e-6d1a-4c55-9a7e-2f1d3b4c5a6e.webp"
```

---

## Anmeldung

Drei Wege, in dieser Reihenfolge geprüft:

1. `AUTH_DISABLED=true` (nur lokal in `.dev.vars`): alles erlaubt.
2. `Authorization: Bearer inv_…`: API-Token für Skripte und KI-Agenten, in der App angelegt (siehe
   [API-Tokens](#api-tokens)). Ohne CSRF-Prüfung, weil Browser diesen Header nie automatisch mitschicken.
   Übergangsweise gilt auch das frühere Secret `API_TOKEN`, solange es gesetzt ist.
3. Session-Cookie `inv_session` aus `POST /api/auth/login`: für die App. HttpOnly, Secure, SameSite=Lax,
   180 Tage. Ist die Session älter als einen Tag, setzt die nächste Anfrage ein neues Cookie mit vollen
   180 Tagen – ein benutztes Gerät bleibt also angemeldet. Schreibende Formular-/Text-Anfragen von fremder
   Herkunft lehnt der CSRF-Schutz ab (403).

Sonst 401.

Das Cookie ist mit einem Schlüssel aus dem Secret `SESSION_SECRET` signiert, nicht aus dem Passwort. Es
enthält die Version des Passworts: Ein neues Passwort (in der App oder per `APP_PASSWORD`) meldet alle
anderen Geräte ab, ein neues `SESSION_SECRET` alle.

**Welches Passwort gilt?** Das in der App gesetzte (`POST /api/auth/password`), sonst `APP_PASSWORD`. Wird
`APP_PASSWORD` später auf einen neuen Wert gesetzt, gilt wieder dieses – so setzt man ein vergessenes
Passwort zurück.

### `POST /api/auth/login`

```bash
curl -i -X POST "$B/api/auth/login" -H "$J" -d '{ "password": "1234" }'
# → 204 mit Set-Cookie: inv_session=…
```

Falsch: 401 mit „Noch N Versuche“. Nach 5 Fehlversuchen in 15 Minuten je Adresse (`CF-Connecting-IP`; IPv6
zählt je /64-Netz): 429 mit `Retry-After` in Sekunden – dann auch für das richtige Passwort, bis das Fenster
abgelaufen ist. Zusätzlich gilt eine Grenze über alle Adressen: Nach 20 Fehlversuchen in 15 Minuten bekommt
jede neue Anmeldung 429. Bereits angemeldete Geräte und API-Tokens sind davon nicht betroffen.

### `POST /api/auth/password` – Passwort ändern (204)

Braucht eine Session (per API-Token 403 `forbidden`) und zusätzlich das aktuelle Passwort. Das neue Passwort
hat 8 bis 200 Zeichen. Die App ruft das unter Mehr › Konto auf.

```json
{ "current_password": "12345678", "new_password": "vier-zufaellige-woerter-reichen" }
```

Antwort 204 mit `Set-Cookie: inv_session=…` (neue Session für dieses Gerät).

- Das neue Passwort gilt sofort; alle anderen Sessions sind ungültig.
- Aktuelles Passwort falsch: 400 `validation_error` mit `details[0].path = "current_password"` und „Noch N
  Versuche“. Es zählt wie ein Fehlversuch beim Login (gleiche Sperre, 429).
- Neues Passwort zu kurz oder gleich dem aktuellen: 400 mit `path = "new_password"`.
- Mit `AUTH_DISABLED=true`: 409.
- Gespeichert wird nur ein Hash in der Tabelle `app_password`; er steht weder im Export noch in den Backups.

### `POST /api/auth/logout`

Löscht das Cookie (204). Die App leert dabei auch den Offline-Speicher.

### API-Tokens

Für Skripte und KI-Agenten, angelegt in der App unter Mehr › Für Skripte und KI-Agenten. Ein Token
(`inv_` + 43 Zeichen) darf alles außer Tokens verwalten und das Passwort ändern. Gespeichert wird nur sein
SHA-256 in der Tabelle `api_tokens`; das Token selbst ist nur in der Antwort beim Anlegen sichtbar. Höchstens 10
Tokens. Tokens stehen weder im Export noch in den Backups. Die folgenden Routen brauchen eine Session (per
API-Token 403 `forbidden`).

| Route | Antwort |
|---|---|
| `GET /api/tokens` | `{ "tokens": [{ "id", "name", "prefix", "created_at", "last_used_at" }] }`, neueste zuerst. `prefix` = die ersten 9 Zeichen, `last_used_at` höchstens stündlich aktualisiert |
| `POST /api/tokens` `{ "name": "Claude" }` | 201, dasselbe Objekt plus `token`. Name 1–60 Zeichen; das 11. Token → 400 |
| `DELETE /api/tokens/:id` | 204, das Token gilt sofort nicht mehr (401). Unbekannt → 404 |

### `GET /api/auth/me`

Ohne Anmeldung erreichbar.

```json
{
  "authenticated": false,
  "auth_required": true,
  "password_configured": true,
  "public_base_url": null,
  "language": null,
  "default_language": "en"
}
```

- `authenticated`: Session-Cookie oder API-Token gültig. Ein Cookie mit falscher Signatur oder zu einem
  älteren Passwort zählt als nicht angemeldet.
- `auth_required`: `false` nur lokal mit `AUTH_DISABLED=true`.
- `password_configured`: `false`, wenn `APP_PASSWORD` oder `SESSION_SECRET` fehlt oder `SESSION_SECRET` zu
  kurz ist. Die Login-Seite zeigt dann „Server ist noch nicht eingerichtet“.
- `public_base_url`: die Worker-Variable `PUBLIC_BASE_URL` (Basis der QR-Etiketten), `null` = Adresse der App.
- `language`: die im Konto gewählte Sprache (`"en"` oder `"de"`), `null` = Standard der Instanz. Ohne Anmeldung
  immer `null`.
- `default_language`: Standardsprache der Instanz (`language` in `app.config.ts`).

### `PATCH /api/auth/me`

Sprache des Kontos setzen, nur mit Session (per API-Token 403). Gespeichert in D1 (Tabelle `account_settings`),
gilt also auf allen Geräten. Nicht im Export und nicht in den Backups.

```json
{ "language": "de" }
```

`"en"`, `"de"` oder `null` (zurück zum Standard der Instanz); anderes → 400. Antwort: der Status wie bei
`GET /api/auth/me`.

---

## Kategorien

Eine Kategorie legt fest, welche Felder beim Anlegen eines Teils erscheinen, welche Einheit neue Teile
bekommen und welche Werte als Chips auf der Card stehen. Teile verweisen über den Namen auf ihre Kategorie
(`items.category`, Groß-/Kleinschreibung egal).

- **Startbestand** (Migration 0004): Schrauben, Muttern, Unterlegscheiben, Einschmelzgewinde, Magnete,
  Stellringe, Spindeln, Lager, Filament und Sonstiges.
- **Filament-Kategorien** haben immer die Felder `nenngewicht_g`, `leergewicht_g` und `bruttogewicht_g`.
  Sie stehen nicht in `fields` und dürfen dort auch nicht vorkommen. Einheit immer `g`, nie geschätzt.
- **„Filament“ und „Sonstiges“** lassen sich nicht umbenennen oder löschen (409); ihre Felder schon.

### Objekt `Category`

```json
{
  "id": 1,
  "name": "Schrauben",
  "item_type": "part",
  "unit": "Stk",
  "estimate": true,
  "fields": [
    { "key": "gewinde", "label": "Gewinde", "kind": "select", "options": ["M2", "M2.5", "M3"] },
    { "key": "laenge_mm", "label": "Länge", "kind": "number", "unit": "mm" },
    { "key": "norm", "label": "Norm", "kind": "text" }
  ],
  "summary": ["gewinde", "laenge_mm"],
  "item_count": 12,
  "created_at": "2026-12-11T14:03:00Z",
  "updated_at": "2026-12-11T14:03:00Z"
}
```

| Feld | Bedeutung |
|---|---|
| `estimate` | Neue Teile standardmäßig schätzen (Wenig/Mittel/Viel) statt zählen |
| `fields[].kind` | `text`, `number`, `select` (Vorschläge aus `options`, freie Eingabe bleibt möglich), `color` |
| `fields[].unit` | Nur bei `number` |
| `fields[].default` | Vorbelegung neuer Teile, passend zum Typ (Zahl bzw. `#RRGGBB`) |
| `summary` | Bis zu 4 Keys aus `fields` für die Chips auf der Card |

### `GET /api/categories`

Alle Kategorien alphabetisch als `{ "categories": [...] }`.

```bash
curl "$B/api/categories"
```

### `POST /api/categories` – anlegen (201)

Pflicht ist nur `name`. Standard: `item_type` = `part`, `unit` = `pcs` bzw. `Stk` (Sprache der Anfrage), keine Felder. Name schon
vergeben → 409. Doppelte Keys, feste Filament-Keys oder `summary`-Keys ohne Feld → 400 mit `details`.

```bash
curl -X POST "$B/api/categories" -H "$J" -d '{
  "name": "Kabel", "unit": "m",
  "fields": [
    { "key": "querschnitt_mm", "label": "Querschnitt", "kind": "number", "unit": "mm" },
    { "key": "farbe", "label": "Farbe", "kind": "select", "options": ["Rot", "Schwarz", "Blau"] }
  ],
  "summary": ["querschnitt_mm", "farbe"]
}'
```

### `PATCH /api/categories/:id` – ändern oder umbenennen

`fields` und `summary` werden komplett ersetzt. Ohne `summary` fallen Keys entfernter Felder aus den
Chips. Entfernte Felder löschen keine Werte: Sie bleiben bei den Teilen als freie Attribute. Umbenennen
ändert in einem Zug die Kategorie aller betroffenen Teile. `item_type` ist fest.

```bash
curl -X PATCH "$B/api/categories/1" -H "$J" -d '{ "name": "Zylinderschrauben" }'
```

### `DELETE /api/categories/:id` – löschen (204)

Die Teile der Kategorie kommen nach „Sonstiges“ (Filament nach „Filament“), ihre Werte bleiben als freie
Attribute erhalten.

---

## Backups

Wöchentlich sichert ein Cron-Trigger (sonntags 03:00 UTC) den Inhalt von `GET /api/export` als
`backups/inventar-<Zeitpunkt>.json` in R2. Die neuesten 5 bleiben, ältere werden beim Sichern gelöscht.
Fotos sind nicht enthalten.

### `GET /api/backups`

`{ "backups": [{ "name": "inventar-2026-12-13T03-00-00Z.json", "size": 10658, "created_at": "…" }] }`,
neueste zuerst.

### `POST /api/backups` – jetzt sichern (201)

Ohne Body. Antwort: das neue Backup. Danach bleiben wieder die neuesten 5.

```bash
curl -X POST -H "Authorization: Bearer $INV_TOKEN" "$B/api/backups"
```

### `GET /api/backups/:name` – herunterladen

Liefert die Datei als Download. Unbekannte oder ungültige Namen → 404.

```bash
curl -OJ -H "Authorization: Bearer $INV_TOKEN" "$B/api/backups/inventar-2026-12-13T03-00-00Z.json"
```

---

## Export, OpenAPI

### `GET /api/export`

Komplettes Backup `{ exported_at, locations, categories, items }` als Download
(`Content-Disposition: attachment; filename="inventar-JJJJ-MM-TT.json"`).

```bash
curl -OJ "$B/api/export"
```

### `GET /api/openapi.json`

OpenAPI 3.1 mit allen Routen und Schemas, erzeugt aus den zod-Schemas in `src/shared/schemas.ts`.

```bash
curl "$B/api/openapi.json"
```

---

## Direkt auf die lokale DB (nur lesen)

```bash
npx wrangler d1 execute inventory --local --command "SELECT id, name, quantity, unit FROM items"
```

Schreiben bitte über die API. Nur dort greifen Validierung, Filament-Rechnung und `updated_at`.
