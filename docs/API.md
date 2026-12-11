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
- **Anmeldung:** kommt erst in Phase 3. Danach gilt für Skripte `Authorization: Bearer $API_TOKEN`.
  Lokal mit `AUTH_DISABLED=true` in `.dev.vars` braucht es keinen Header.

### Fehler

Alle Fehler haben dieselbe Form, die Meldung ist deutsch:

```json
{ "error": { "code": "not_found", "message": "Teil #999 wurde nicht gefunden." } }
```

Bei `validation_error` gibt es zusätzlich `details` mit den betroffenen Feldern:

```json
{
  "error": {
    "code": "validation_error",
    "message": "Ungültige Eingabe – name: Name darf nicht leer sein",
    "details": [{ "path": "name", "message": "Name darf nicht leer sein" }]
  }
}
```

| Code | Status | Wann |
|---|---|---|
| `validation_error` | 400 / 415 | Ungültige Felder, kaputtes JSON, falscher Content-Type, `weigh` bei Nicht-Filament |
| `not_found` | 404 | Teil/Ort existiert nicht, unbekannter API-Pfad |
| `conflict` | 409 | Ort löschen, der nicht leer ist; Ort in eigenen Unterort verschieben |
| `unauthorized` | 401 | ab Phase 3: nicht angemeldet |
| `rate_limited` | 429 | ab Phase 3: zu viele Fehlversuche beim Login |
| `internal` | 500 | Unerwarteter Fehler, Details im Worker-Log |

### Hinweis für Windows / PowerShell

In Windows PowerShell ist `curl` ein Alias für `Invoke-WebRequest`. Dort `curl.exe` schreiben. JSON im
Body am einfachsten in einfache Anführungszeichen setzen und innere `"` verdoppeln, oder Git Bash nutzen.
Die Beispiele unten sind für Bash geschrieben.

```bash
B=http://localhost:5173
J='Content-Type: application/json'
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

Pflicht ist nur `name`. Standardwerte: `item_type` = `part`, `category` = `Sonstiges`, `quantity` = 0,
`attributes` = `{}`. `unit` kommt aus der Kategorie-Vorlage, sonst `Stk`. Filament hat immer `g`.
Für Kleinteile, die nicht gezählt werden, `"stock_level": "medium"` (bzw. `low`/`high`) statt `quantity` schicken.

```bash
curl -X POST "$B/api/items" -H "$J" -d '{
  "name": "Sechskantmutter M3",
  "category": "Muttern",
  "location_id": 2,
  "quantity": 100,
  "min_quantity": 20,
  "attributes": { "gewinde": "M3", "form": "Sechskant", "material": "Edelstahl A2" }
}'
```

Filament: Sind `leergewicht_g` und `bruttogewicht_g` angegeben, berechnet der Server `quantity`.

```bash
curl -X POST "$B/api/items" -H "$J" -d '{
  "item_type": "filament",
  "name": "PLA Weiß",
  "category": "Filament",
  "location_id": 3,
  "min_quantity": 200,
  "attributes": { "material": "PLA", "nenngewicht_g": 1000, "leergewicht_g": 200, "bruttogewicht_g": 1150 }
}'
# → quantity: 950, unit: "g"
```

### `PATCH /api/items/:id` – bearbeiten

Nur mitgeschickte Felder ändern sich. **`attributes` wird komplett ersetzt**, also immer das ganze Objekt
schicken. `null` löscht `location_id`, `min_quantity` oder `notes`.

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

## Kategorien, Export, OpenAPI

### `GET /api/categories`

Liefert `templates` (Vorlagen mit Feldern, siehe `src/shared/categories.ts`) und `categories` (in der DB
verwendete Kategorien mit Anzahl). Vorlagen gibt es für Schrauben, Muttern, Unterlegscheiben,
Einschmelzgewinde, Magnete, Stellringe, Spindeln, Lager, Filament und Sonstiges.

```bash
curl "$B/api/categories"
```

### `GET /api/export`

Komplettes Backup `{ exported_at, locations, items }` als Download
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
