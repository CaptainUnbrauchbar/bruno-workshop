# API – Druckwarteschlange

Vollständige Beschreibung als OpenAPI 3.1: `GET /api/openapi.json` (nach der Anmeldung). Hier die wichtigsten
Aufrufe mit curl.

## Anmeldung

Zwei Wege:

- **API-Token** (für Skripte und KI-Agenten): in der App unter **Mehr › Für Skripte und KI-Agenten** anlegen. Das
  Token (`pq_…`) wird nur einmal angezeigt und handelt mit den Rechten der Person, die es angelegt hat. Kein
  Cookie, kein CSRF-Header nötig. Tokens verwalten und die PIN ändern geht nur angemeldet in der App.
  Mit Token eingereichte Aufträge sind **nachrangig** (`via_api: true`): Sie kommen ans Ende der Warteschlange, und
  neue Aufträge aus der App reihen sich vor ihnen ein. Der Platz kann also nach hinten rutschen.
- **Session-Cookie** (wie der Browser): `POST /api/auth/login` mit Name und PIN. Schreibende Anfragen brauchen
  dann zusätzlich einen `Origin`-Header der App (CSRF-Schutz).

```bash
BASE=http://localhost:5174

# Mit API-Token
H=(-H "Authorization: Bearer pq_…")

# … oder mit Cookie
curl -c jar.txt -H "Content-Type: application/json" -d '{"name":"Admin","pin":"1234"}' $BASE/api/auth/login
H=(-b jar.txt -H "Origin: $BASE")

curl "${H[@]}" $BASE/api/auth/me
```

## Sprache

Fehlermeldungen (`message`) kommen in der Sprache aus `Accept-Language` (`en` oder `de`), ohne passenden Header in
der Standardsprache der Instanz (`default_language` in `GET /api/auth/me`). Die Codes (`code`) sind in allen Sprachen
gleich – Skripte sollten auf sie prüfen, nicht auf den Text.

```bash
curl "${H[@]}" -H "Accept-Language: de" $BASE/api/jobs/99999
# {"error":{"code":"not_found","message":"Auftrag #99999 wurde nicht gefunden."}}
```

Die eigene Sprache (gilt auf allen Geräten und für Push-Nachrichten) setzt `PATCH /api/auth/me` – nur mit Session,
nicht mit API-Token; `null` = Standard der Instanz:

```bash
curl -b jar.txt -H "Origin: $BASE" -H "Content-Type: application/json" -X PATCH $BASE/api/auth/me \
  -d '{"language":"de"}'
```

## Aufträge

```bash
# Eigene Aufträge mit Platz in der Warteschlange, Zahl ungelesener Nachrichten und Länge beider Schlangen
curl "${H[@]}" $BASE/api/jobs

# Einreichen (spool_id/color_hex optional: Spule aus GET /api/filaments)
curl "${H[@]}" -H "Content-Type: application/json" $BASE/api/jobs -d '{
  "printer": "3d",
  "title": "Halterung für Fahrradlicht",
  "description": "Für 25-mm-Lenker, gerne in Schwarz.",
  "links": [{ "url": "https://www.printables.com/model/12345", "label": null }],
  "quantity": 2, "material": "PETG", "color": "Schwarz", "needed_by": "2026-12-20"
}'
# material/color sind freier Text. Feste Codes, die die App übersetzt anzeigen: material "undecided" (keine Ahnung,
# der Admin wählt) oder "any" (egal), color "any" (egal).

# Datei anhängen (roher Body; kind = model | image | document). Bei Modellen optional Volumen und Maße
# (die App rechnet sie im Browser aus) für die Filament-Schätzung.
curl "${H[@]}" -X PUT -H "Content-Type: application/octet-stream" --data-binary @halter.stl \
  "$BASE/api/jobs/9/files?kind=model&name=halter.stl&volume_cm3=12.4&size_x=42&size_y=18&size_z=12"

# Ändern und zurückziehen – beides nur, solange er wartet; danach bleibt er dauerhaft im Archiv
curl "${H[@]}" -X PATCH -H "Content-Type: application/json" -d '{"quantity":3}' $BASE/api/jobs/9
curl "${H[@]}" -X DELETE $BASE/api/jobs/9
```

## Verlauf (Nachrichten)

```bash
curl "${H[@]}" $BASE/api/jobs/9/events                       # Nachrichten und Statuswechsel, älteste zuerst
curl "${H[@]}" -H "Content-Type: application/json" -d '{"body":"Geht auch in Grau?"}' $BASE/api/jobs/9/comments
curl "${H[@]}" -H "Content-Type: application/json" -d '{"last_event_id":12}' $BASE/api/jobs/9/read
curl "${H[@]}" -X DELETE $BASE/api/jobs/9/comments/12       # eigene Nachricht (Admins: alle)
```

## Filament

```bash
# Spulen aus der Inventar-App (connected: false, wenn nicht eingerichtet oder nicht erreichbar)
curl "${H[@]}" $BASE/api/filaments

# Foto einer Spule: Pfad steht als image_url an der Spule (null ohne Foto), durchgereicht aus der Inventar-App
curl "${H[@]}" -o spule.webp "$BASE/api/filaments/7/image/0b8f6c1e-6d1a-4c55-9a7e-2f1d3b4c5a6e.webp"
```

## Benachrichtigungen (Web Push)

Normalerweise erledigt das die App selbst (Mehr › Benachrichtigungen).

```bash
curl "${H[@]}" $BASE/api/push/key                             # VAPID-Schlüssel für pushManager.subscribe
curl "${H[@]}" -X POST $BASE/api/push/test                    # Testnachricht an die eigenen Geräte
```

## Admin

```bash
curl "${H[@]}" "$BASE/api/admin/jobs?status=queued&printer=3d"

# Status mit Nachricht (landet im Verlauf, Besitzer bekommt eine Push-Benachrichtigung)
curl "${H[@]}" -X PATCH -H "Content-Type: application/json" \
  -d '{"status":"rejected","comment":"Zu groß – kannst du es geteilt hochladen?"}' $BASE/api/admin/jobs/8

# Fertigmelden mit Filamentverbrauch; deduct zieht ihn über die Inventar-App von der Spule ab (einmal je Auftrag)
curl "${H[@]}" -X PATCH -H "Content-Type: application/json" \
  -d '{"status":"done","comment":"Liegt im Regal.","filament":{"spool_id":7,"grams":23,"deduct":true}}' \
  $BASE/api/admin/jobs/2

curl "${H[@]}" -X POST -H "Content-Type: application/json" -d '{"direction":"top"}' $BASE/api/admin/jobs/4/move
curl "${H[@]}" -X DELETE $BASE/api/admin/jobs/6/files        # Dateien eines erledigten Auftrags sofort löschen

curl "${H[@]}" $BASE/api/admin/users
curl "${H[@]}" -H "Content-Type: application/json" -d '{"name":"Jana","pin":"482913"}' $BASE/api/admin/users
curl "${H[@]}" -X PATCH -H "Content-Type: application/json" -d '{"active":false}' $BASE/api/admin/users/5

# Speicher, Export, Backups
curl "${H[@]}" $BASE/api/admin/storage
curl "${H[@]}" -X POST $BASE/api/admin/storage/purge          # abgelaufene Dateien jetzt löschen
curl "${H[@]}" -o export.json $BASE/api/admin/export
curl "${H[@]}" $BASE/api/admin/backups
curl "${H[@]}" -X POST $BASE/api/admin/backups
```

## Fehler

```json
{ "error": { "code": "validation_error", "message": "Invalid input – title: …", "details": [{ "path": "title", "message": "…" }] } }
```

Codes: `not_found` (404, auch für fremde Aufträge und gelöschte Dateien), `validation_error` (400/411/413/415,
auch falsche aktuelle PIN beim PIN-Wechsel), `conflict` (409, z. B. Name vergeben oder Filament schon
abgezogen), `unauthorized` (401, auch ungültiges API-Token), `forbidden` (403: kein Admin, Auftrag nicht mehr
änderbar, CSRF, Tokens/PIN per API-Token), `rate_limited` (429, mit `Retry-After`), `inventory_unavailable`
(502, Inventar-App nicht erreichbar), `internal` (500).
