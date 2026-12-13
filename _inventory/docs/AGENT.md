# Werkstatt-Inventar – Anleitung für KI-Agenten

Du hast Zugriff auf das **Werkstatt-Inventar**, eine Web-App, in der eine Person ihre Werkstatt-Kleinteile
(Schrauben, Muttern, Magnete, Lager …), Mechanik-Bauteile und 3D-Druck-Filamente verwaltet. Über die HTTP-API
kannst du Teile suchen, Bestände ändern, Filament-Spulen wiegen, neue Teile und Lagerorte anlegen und umräumen.

## Zugang

| | |
| --- | --- |
| Basis-URL | `https://inventory-app.f-frankreiter.workers.dev` (eigene Instanz: deren Adresse einsetzen) |
| Anmeldung | Header `Authorization: Bearer <TOKEN>` bei **jeder** Anfrage |
| Token | beginnt mit `inv_`, steht in der Umgebungsvariable `INV_TOKEN` |
| Format | JSON (UTF-8), Feldnamen in `snake_case`. Requests mit Body brauchen `Content-Type: application/json` |
| Vollständige Spezifikation | `GET /api/openapi.json` (OpenAPI 3.1, braucht ebenfalls das Token) |

**Umgang mit dem Token:** Es ist ein Passwort. Nie ausgeben, loggen, in URLs, Dateien, Commits oder Nachrichten
schreiben. Nur aus `INV_TOKEN` lesen und im `Authorization`-Header senden. Das Token darf alles, was die App
darf: lesen, ändern, löschen. Nur Tokens verwalten und das Passwort ändern geht damit nicht.

Die Beispiele nutzen curl in Bash, jeder HTTP-Client geht genauso (in Windows PowerShell `curl.exe` schreiben):

```bash
BASE=https://inventory-app.f-frankreiter.workers.dev
AUTH="Authorization: Bearer $INV_TOKEN"
J="Content-Type: application/json"
```

### Zugang prüfen

```bash
curl -s -H "$AUTH" $BASE/api/auth/me
# {"authenticated":true,"auth_required":true,"password_configured":true,"public_base_url":null}
```

`authenticated: false` heißt: Token ungültig oder widerrufen. Dann abbrechen und der Person Bescheid geben,
nicht weiter probieren. Ein neues Token legt sie in der App an (Mehr › Für Skripte und KI-Agenten).

## Wichtige Regeln

1. **Mengen über `adjust` und `weigh` ändern**, nie per `PATCH quantity`. Nur dort rechnet der Server
   atomar und hält bei Filament das Bruttogewicht stimmig.
2. **`PATCH` ersetzt `attributes` komplett.** Erst das Teil lesen, im Objekt ändern, dann das ganze Objekt
   zurückschicken. Sonst gehen alle anderen Attribute verloren.
3. **Vor dem Löschen fragen.** `DELETE` auf Teile, Orte und Kategorien lässt sich nicht rückgängig machen. Lösche
   nur, wenn die Person es ausdrücklich will, und nenne vorher Name und ID.
4. **Keine Doppelten.** `POST` ist nicht idempotent. Vor dem Anlegen suchen, ob es das Teil schon gibt. Nach
   Timeout oder Netzfehler erst nachsehen, ob es angelegt wurde, bevor du es erneut versuchst.
5. **In der Sprache der Daten schreiben.** Namen, Notizen und Kategorien bleiben, wie die Person sie angelegt hat;
   schau dir vorhandene Teile an und schreib neue genauso (in einer deutschen Instanz Zahlen im Namen mit Komma,
   `1,75 mm`). Die eingebaute Kategorie heißt in der API immer `Sonstiges`, auch wenn die App sie auf Englisch
   „Other“ nennt. Attribut-Keys: Kleinbuchstaben, ohne Umlaute, snake_case, Einheit als Suffix (`laenge_mm`,
   `kraft_kg`, `temp_duese`).
6. **Sparsam abfragen.** Für Übersichten einmal `GET /api/items` laden und selbst filtern statt viele
   Einzelabfragen.
7. **Nicht erreichbar per Token:** `/api/tokens`, `POST /api/auth/password` und `PATCH /api/auth/me` (Sprache)
   antworten mit `403 forbidden`.

## Datenmodell in Kürze

Ein Teil (`Item`):

```json
{
  "id": 7, "item_type": "filament", "name": "PETG Matte Schwarz", "category": "Filament",
  "location_id": 3, "location_path": "Filament-Trockenbox",
  "quantity": 930, "min_quantity": 200, "stock_level": null, "unit": "g", "is_low": false,
  "price": 22.99, "image_key": null, "notes": null,
  "attributes": { "material": "PETG Matte", "hersteller": "Bambu Lab", "farbe_name": "Schwarz",
                  "farbe_hex": "#1A1A1A", "durchmesser_mm": 1.75, "nenngewicht_g": 1000,
                  "leergewicht_g": 250, "bruttogewicht_g": 1180 },
  "created_at": "2026-12-11T03:00:25Z", "updated_at": "2026-12-12T18:14:42Z"
}
```

| Feld | Bedeutung |
| --- | --- |
| `item_type` | `part` (Bauteil) oder `filament` (Spule) |
| `quantity` | Bestand in `unit`. Bei Filament: **Netto-Restgewicht in g** (ohne Spule) |
| `min_quantity` | Mindestbestand, `null` = keiner |
| `stock_level` | `null` = gezählt. Sonst geschätzt: `low` / `medium` / `high` (Wenig/Mittel/Viel), nur bei Bauteilen, `quantity` hat dann keine Bedeutung |
| `is_low` | „Bald leer“: geschätzt `low`, oder gezählt mit `quantity <= min_quantity` |
| `price` | Euro, `null` = unbekannt. Bauteil: je Einheit. Filament: ganze Spule (Bezug `nenngewicht_g`) |
| `category` | Name einer Kategorie. Sie legt die üblichen Attribut-Keys fest (`GET /api/categories`) |
| `attributes` | Flaches Objekt, Werte `string`, `number` oder `boolean`, höchstens 50 |
| `location_path` | Pfad des Lagerorts, z. B. `Werkstattregal › Sortimentskasten Schrauben` |

**Filament:** Füllstand = `quantity / nenngewicht_g`. Der Name folgt der Regel `Material [Zusatz] Farbe`
aus `material`, `zusatz` und `farbe_name`: „PLA Basic Weiß“, „PLA Matte Schwarz“. „Matte“ gehört ins Material
(`"material": "PLA Matte"`), Produktlinien wie Basic, Texture oder Lite in `zusatz`. Abweichende Namen sind
gewollte Ausnahmen, nicht umbenennen.

**Lagerorte** bilden einen Baum (Regal › Kiste › Fach): `id`, `name`, `parent_id`, `path`, `item_count`,
`child_count`.

**IDs** werden nie wiederverwendet. QR-Etiketten enthalten `<BASE>/item/<id>` bzw. `<BASE>/location/<id>`:
Bekommst du so einen Link, ist die Zahl am Ende die ID.

## Rezepte

### Teil finden

```bash
curl -s -H "$AUTH" "$BASE/api/items?q=m3%20senkkopf"
```

Jedes Wort in `q` muss vorkommen, in Name, Kategorie, Notizen, Ortspfad oder einem Attributwert. Groß- und
Kleinschreibung egal, `×` = `x`, `1,75` = `1.75`. Weitere Filter: `type=part|filament`, `category=Schrauben`,
`location_id=2` (nur direkt an diesem Ort), `low=1`. Antwort: `{ "items": [...] }`, nach Name sortiert.
Mehrere Treffer: die Person fragen, welches Teil gemeint ist, statt zu raten.

### Entnehmen oder nachkaufen (gezählte Teile)

```bash
curl -s -H "$AUTH" -H "$J" -X POST $BASE/api/items/1/adjust -d '{ "delta": -5 }'   # 5 entnommen
curl -s -H "$AUTH" -H "$J" -X POST $BASE/api/items/1/adjust -d '{ "delta": 100 }'  # 100 nachgekauft
```

Antwort: das Teil mit neuer `quantity`. Die Menge wird nie negativ. Bei geschätztem Bestand (`stock_level`
gesetzt) kommt 400. Dann stattdessen den Füllstand setzen:

```bash
curl -s -H "$AUTH" -H "$J" -X PATCH $BASE/api/items/4 -d '{ "stock_level": "low" }'
curl -s -H "$AUTH" -H "$J" -X PATCH $BASE/api/items/4 -d '{ "stock_level": null, "quantity": 180 }'  # wieder zählen
```

### Filament-Spule wiegen

Die Person wiegt die Spule samt Rolle und nennt das Bruttogewicht:

```bash
curl -s -H "$AUTH" -H "$J" -X POST $BASE/api/items/7/weigh -d '{ "bruttogewicht_g": 812 }'
# → quantity = 812 − leergewicht_g
```

Geht nur bei Filament mit hinterlegtem `leergewicht_g`, sonst 400. Verbrauch in Gramm (z. B. „der Druck hat
43 g gebraucht“) bucht `adjust` mit `{ "delta": -43 }`.

### Was ist bald leer? (Einkaufsliste)

```bash
curl -s -H "$AUTH" "$BASE/api/items?low=1"
```

### Was liegt wo?

```bash
curl -s -H "$AUTH" $BASE/api/locations                         # alle Orte, Baumreihenfolge
curl -s -H "$AUTH" "$BASE/api/locations/1?recursive=1"         # Ort mit Unterorten und allen Teilen darin
```

### Neues Bauteil anlegen

Erst nachsehen, ob es das Teil schon gibt (Suche), und welche Felder die Kategorie hat:

```bash
curl -s -H "$AUTH" $BASE/api/categories    # { "categories": [{ "name", "unit", "estimate", "fields": [{ "key", ... }] }] }
curl -s -H "$AUTH" -H "$J" -X POST $BASE/api/items -d '{
  "name": "Sechskantmutter M3",
  "category": "Muttern",
  "location_id": 2,
  "quantity": 100,
  "min_quantity": 20,
  "price": 0.04,
  "attributes": { "gewinde": "M3", "form": "Sechskant", "material": "Edelstahl A2" }
}'
```

Antwort `201` mit dem Teil. Pflicht ist nur `name`. Standard: `item_type` `part`, Kategorie `Sonstiges`,
`quantity` 0, Einheit aus der Kategorie (sonst `pcs` bzw. mit `Accept-Language: de` `Stk`). Nutze die Keys aus `fields` der Kategorie und die
Schreibweise der vorhandenen Werte (`select`-Felder haben `options`). Eine unbekannte Kategorie wird ohne
Felder angelegt, also lieber eine vorhandene nehmen. Kleinteile, die man nicht zählt: `"stock_level":
"medium"` statt `quantity`.

### Neue Filament-Spule anlegen

Ohne `name` baut der Server ihn aus Material, Zusatz und Farbe:

```bash
curl -s -H "$AUTH" -H "$J" -X POST $BASE/api/items -d '{
  "item_type": "filament",
  "category": "Filament",
  "location_id": 3,
  "min_quantity": 200,
  "price": 19.99,
  "attributes": { "material": "PLA", "zusatz": "Basic", "farbe_name": "Weiß", "farbe_hex": "#FFFFFF",
                  "hersteller": "Bambu Lab", "durchmesser_mm": 1.75,
                  "nenngewicht_g": 1000, "leergewicht_g": 250, "bruttogewicht_g": 1250 }
}'
# → name "PLA Basic Weiß", quantity 1000, unit "g"
```

Mit `leergewicht_g` und `bruttogewicht_g` rechnet der Server `quantity` selbst. Leergewicht unbekannt: weglassen
und `quantity` (Netto in g) angeben. `nenngewicht_g` ist die Füllmenge laut Kauf (1000, 750, 800 …).

### Teil ändern oder umräumen

```bash
curl -s -H "$AUTH" -H "$J" -X PATCH $BASE/api/items/1 -d '{ "location_id": 5, "notes": "Fach B2" }'
```

Nur mitgeschickte Felder ändern sich, `null` löscht `location_id`, `min_quantity`, `price` oder `notes`. Für
Attribute (Regel 2): erst `GET /api/items/1`, dann das ganze `attributes`-Objekt mit der Änderung schicken.

### Lagerort anlegen

```bash
curl -s -H "$AUTH" -H "$J" -X POST $BASE/api/locations -d '{ "name": "Kiste Elektronik", "parent_id": 1 }'
```

`PATCH /api/locations/:id` benennt um oder verschiebt (`parent_id`). Ein Ort lässt sich nur löschen, wenn er
leer ist (sonst 409).

### Foto

```bash
curl -s -H "$AUTH" -X PUT -H "Content-Type: image/webp" --data-binary @foto.webp $BASE/api/items/1/image
```

Roher Body, `image/webp` oder `image/jpeg`, höchstens 300 KB (vorher auf etwa 800 px Breite verkleinern).
Ersetzt ein vorhandenes Foto. Abrufen: `GET /api/images/<image_key>`.

### Sicherung

`GET /api/export` liefert alles als JSON (Orte, Kategorien, Teile). `POST /api/backups` legt sofort ein Backup
an. Jeden Sonntag läuft das ohnehin automatisch.

## Fehler

Alle Fehler haben dieselbe Form. Werte `code` aus; `message` ist für Menschen. Sie steht in der Sprache aus
`Accept-Language` (`en` oder `de`), ohne Header in der Standardsprache der Instanz. Für Meldungen an eine
deutschsprachige Person also `-H "Accept-Language: de"` mitschicken:

```json
{ "error": { "code": "validation_error", "message": "Invalid input – name: Name must not be empty",
             "details": [{ "path": "name", "message": "Name must not be empty" }] } }
```

| Status | `code` | Was tun |
| --- | --- | --- |
| 400 | `validation_error` | Eingabe korrigieren, `details` nennt das Feld. Nicht unverändert wiederholen |
| 401 | `unauthorized` | Token ungültig oder widerrufen: abbrechen und der Person Bescheid geben |
| 403 | `forbidden` | Geht nicht per Token (Tokens, Passwort, Sprache). Die Person muss es in der App tun |
| 404 | `not_found` | ID falsch oder Teil gelöscht: neu suchen |
| 409 | `conflict` | Z. B. Ort nicht leer, Kategoriename vergeben: der Person erklären |
| 413 / 415 | `validation_error` | Bild zu groß bzw. falscher `Content-Type` |
| 500 | `internal` | Einmal später wiederholen, sonst melden |
| 503 | `not_configured` | Server nicht eingerichtet: melden, nicht wiederholen |

## Weitere Endpunkte

`GET /api/openapi.json` beschreibt alle Routen mit Schemas. Im Projekt erklärt `docs/API.md` jede Route mit
Beispielen.
