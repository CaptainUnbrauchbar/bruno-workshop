# Druckwarteschlange – Anleitung für KI-Agenten

Du hast Zugriff auf die **Druckwarteschlange**, eine Web-App für Druckaufträge an einen 3D-Drucker und einen
Papierdrucker. Über ihre HTTP-API kannst du im Namen der Person, der das API-Token gehört, Aufträge einreichen,
Dateien anhängen, den Stand verfolgen und Nachrichten mit dem Admin austauschen. Der Admin druckt die Aufträge und
meldet sie fertig.

## Zugang

| | |
| --- | --- |
| Basis-URL | `https://printing-queue-app.f-frankreiter.workers.dev` |
| Anmeldung | Header `Authorization: Bearer <TOKEN>` bei **jeder** Anfrage |
| Token | beginnt mit `pq_`, steht in der Umgebungsvariable `PQ_TOKEN` |
| Format | JSON (UTF-8), Feldnamen in `snake_case`; Datei-Uploads als roher Body |
| Vollständige Spezifikation | `GET /api/openapi.json` (OpenAPI 3.1, braucht ebenfalls das Token) |

**Umgang mit dem Token:** Es ist ein Passwort. Nie ausgeben, loggen, in URLs, Dateien, Commits oder Nachrichten
schreiben. Nur aus `PQ_TOKEN` lesen und im `Authorization`-Header senden. Das Token handelt mit den Rechten der
Person, die es angelegt hat: Sie sieht nur ihre eigenen Aufträge.

Die Beispiele unten nutzen curl, jeder HTTP-Client geht genauso:

```bash
BASE=https://printing-queue-app.f-frankreiter.workers.dev
AUTH="Authorization: Bearer $PQ_TOKEN"
```

### Zugang prüfen

```bash
curl -s -H "$AUTH" $BASE/api/auth/me
# {"authenticated":true,"user":{"id":2,"name":"Max","role":"user"},"setup_required":false,
#  "language":"de","default_language":"en"}
```

`authenticated: false` heißt: Token ungültig, widerrufen oder der Zugang ist deaktiviert. Dann abbrechen und der
Person Bescheid geben – nicht weiter probieren.

## Wichtige Regeln

1. **Deine Aufträge sind nachrangig.** Alles, was per API-Token eingereicht wird, steht hinter den Aufträgen, die
   Menschen direkt in der App einreichen (`via_api: true`). Neue App-Aufträge reihen sich **vor** dir ein, dein
   `queue_position` kann also nach hinten rutschen. Das ist gewollt, kein Fehler.
2. **Keine Doppelten.** `POST /api/jobs` ist nicht idempotent. Bei Timeout oder Netzfehler erst mit
   `GET /api/jobs` nachsehen, ob der Auftrag (gleicher Titel, gerade eben angelegt) schon existiert, bevor du es
   erneut versuchst.
3. **In der Sprache der Person schreiben.** Titel, Beschreibung und Nachrichten liest der Admin. `GET /api/auth/me`
   nennt die Sprache des Kontos (`language`; `null` = `default_language` der Instanz). Schreib in dieser Sprache,
   wenn die Person nichts anderes sagt. Fehlermeldungen kommen in der Sprache aus `Accept-Language` (`en`/`de`).
4. **Sparsam abfragen.** Den Stand höchstens alle 60 Sekunden abfragen, besser seltener. Die App selbst frischt
   alle 30 Sekunden auf.
5. **Ändern nur, solange der Auftrag wartet.** Sobald er gedruckt wird, sind Inhalt und Dateien fest. Wünsche
   danach als Nachricht schicken.
6. **Nicht erreichbar:** Tokens verwalten und PIN ändern geht nur in der App (`403` per Token).

## Auftrag einreichen

```bash
curl -s -H "$AUTH" -H "Content-Type: application/json" $BASE/api/jobs -d '{
  "printer": "3d",
  "title": "Halterung für Fahrradlicht",
  "description": "Für einen 25-mm-Lenker. Muss draußen halten, gerne stabil drucken.",
  "links": [{ "url": "https://www.printables.com/model/12345", "label": "Vorlage" }],
  "quantity": 2,
  "material": "PETG",
  "color": "Schwarz",
  "needed_by": "2026-12-20"
}'
```

Antwort `201` mit dem kompletten Auftrag. Merke dir `id`, `queue_position` und `status`.

| Feld | Pflicht | Regeln |
| --- | --- | --- |
| `printer` | ja | `"3d"` oder `"paper"` |
| `title` | ja | 1–120 Zeichen, kurz und eindeutig |
| `description` | ja | 1–5000 Zeichen: was, wofür, Maße, Besonderheiten |
| `links` | nein | bis 10 × `{ "url": "https://…", "label": "…" \| null }`, nur http/https |
| `quantity` | nein | 1–999, Standard 1 |
| `needed_by` | nein | Wunschtermin `JJJJ-MM-TT` |
| **nur 3D** | | |
| `material` | nein | bis 50 Zeichen, z. B. `PLA`, `PETG`, `TPU`, `ASA`, `ABS`, `PA`, `PC`. `"undecided"` = der Admin wählt, `"any"` = egal |
| `color` | nein | bis 50 Zeichen, z. B. `Schwarz`; `"any"` = egal |
| `spool_id`, `color_hex` | nein | Spule aus dem Vorrat, siehe „Filament“ |
| **nur Papier** | | |
| `paper_size` | nein | bis 30 Zeichen, z. B. `A4`, `A3`, `A5`, `Foto 10×15` |
| `color_mode` | nein | `"bw"` (schwarz-weiß) oder `"color"` |
| `duplex` | nein | `true` = beidseitig |

Felder des jeweils anderen Druckers werden ignoriert. Pro Person höchstens **20 wartende Aufträge**.

## Dateien anhängen

Nach dem Anlegen, solange der Auftrag wartet. Der Body ist die Datei selbst (kein Multipart), `Content-Length` ist
Pflicht (curl `--data-binary` setzt ihn). Der Dateityp ergibt sich aus der Endung in `name`.

```bash
curl -s -H "$AUTH" -X PUT -H "Content-Type: application/octet-stream" --data-binary @halter.stl \
  "$BASE/api/jobs/42/files?kind=model&name=halter.stl"
```

| `kind` | Endungen | Größe | Hinweis |
| --- | --- | --- | --- |
| `model` | `.stl`, `.3mf`, `.obj`, `.step`, `.stp` | ≤ 50 MB | 3D-Modelle (STEP ohne Vorschau) |
| `image` | `.webp`, `.jpg` | ≤ 1 MB | Fotos: vorher selbst verkleinern (z. B. 1600 px, WebP/JPEG) |
| `document` | `.pdf` | ≤ 25 MB | z. B. für Papieraufträge |

Höchstens 20 Dateien je Auftrag. Optional bei Modellen: `volume_cm3` (Volumen massiv in cm³) und `size_x`,
`size_y`, `size_z` (Maße in mm) als weitere Query-Parameter; damit schätzt die App den Filamentverbrauch.

Datei entfernen: `DELETE /api/jobs/42/files/<fileId>`.

## Stand verfolgen

```bash
curl -s -H "$AUTH" $BASE/api/jobs        # alle eigenen Aufträge + Länge beider Warteschlangen
curl -s -H "$AUTH" $BASE/api/jobs/42     # ein Auftrag
```

`GET /api/jobs` liefert `{ "jobs": [...], "queues": { "3d": { "waiting", "printing" }, "paper": {...} } }`.

| `status` | Bedeutung | `queue_position` |
| --- | --- | --- |
| `queued` | Wartet in der Schlange | Platz (1 = als Nächstes) |
| `printing` | Wird gerade gedruckt | `null` |
| `done` | Fertig, liegt zum Abholen bereit | `null` |
| `picked_up` | Abgeholt (Endzustand) | `null` |
| `rejected` | Abgelehnt (Endzustand), Begründung im Verlauf | `null` |

Weitere nützliche Felder: `unread_count` (neue Nachrichten vom Admin), `files`, `filament_used_g` und
`filament_cost_eur` (nach dem Fertigmelden), `via_api`.

## Nachrichten (Verlauf)

Jeder Auftrag hat einen Verlauf mit Nachrichten und Statuswechseln (eine Ablehnung steht dort mit Begründung).

```bash
curl -s -H "$AUTH" $BASE/api/jobs/42/events                    # älteste zuerst
curl -s -H "$AUTH" -H "Content-Type: application/json" \
  -d '{"body":"Geht auch in Grau, falls Schwarz leer ist."}' $BASE/api/jobs/42/comments
curl -s -H "$AUTH" -H "Content-Type: application/json" \
  -d '{"last_event_id":17}' $BASE/api/jobs/42/read              # als gelesen markieren
```

Nachrichten bis 2000 Zeichen, in jedem Status möglich. Der Admin bekommt eine Push-Benachrichtigung. Eigene
Nachricht löschen: `DELETE /api/jobs/42/comments/<eventId>`.

## Ändern und zurückziehen

Nur solange `status` `queued` ist:

```bash
curl -s -H "$AUTH" -X PATCH -H "Content-Type: application/json" -d '{"quantity":3}' $BASE/api/jobs/42
curl -s -H "$AUTH" -X DELETE $BASE/api/jobs/42                   # zurückziehen, Antwort 204
```

Bei `PATCH` ändern sich nur mitgeschickte Felder; `links` wird komplett ersetzt. Ein Druckerwechsel reiht den
Auftrag in der anderen Warteschlange neu ein (als API-Auftrag ans Ende).

## Filament (optional)

```bash
curl -s -H "$AUTH" $BASE/api/filaments
```

Liefert `{ "connected", "error", "spools": [...] }`, je Spule u. a. `id`, `material`, `color_name`, `color_hex`,
`manufacturer`, `remaining_g`, `price_per_kg`. Um eine vorhandene Spule zu wünschen, beim Einreichen
`spool_id`, `material`, `color` (= `color_name`) und `color_hex` der Spule mitschicken. Bei `connected: false` die
Felder `material` und `color` frei angeben.

## Fehler

```json
{ "error": { "code": "validation_error", "message": "Invalid input – title: …", "details": [{ "path": "title", "message": "…" }] } }
```

| HTTP | `code` | Was tun |
| --- | --- | --- |
| 400 | `validation_error` | Eingabe nach `message`/`details` korrigieren |
| 401 | `unauthorized` | Token ungültig oder widerrufen → abbrechen, Person informieren |
| 403 | `forbidden` | z. B. Auftrag wird schon gedruckt → nicht wiederholen, ggf. Nachricht schicken |
| 404 | `not_found` | Auftrag gibt es nicht oder gehört jemand anderem |
| 411/413/415 | `validation_error` | Upload: `Content-Length` fehlt, Datei zu groß, falscher Typ |
| 429 | `rate_limited` | Wert aus `Retry-After` (Sekunden) abwarten |
| 502 | `inventory_unavailable` | Inventar gerade weg → ohne Spule weitermachen |
| 500 | `internal` | Später einmal erneut versuchen |

## Ablauf in Kürze

1. `GET /api/auth/me` – Zugang prüfen.
2. Optional `GET /api/filaments` – Spule wählen.
3. `POST /api/jobs` – Auftrag anlegen, `id` merken.
4. `PUT /api/jobs/{id}/files?kind=…&name=…` – Dateien anhängen.
5. Der Person `id`, Status und Platz melden. Hinweis: Als API-Auftrag kann der Platz nach hinten rutschen.
6. Später `GET /api/jobs/{id}` und bei `unread_count > 0` `GET /api/jobs/{id}/events` – auf Rückfragen des Admins
   mit `POST /api/jobs/{id}/comments` antworten.
