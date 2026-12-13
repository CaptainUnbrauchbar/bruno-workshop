# Deploy – Werkstatt-Inventar auf Cloudflare

Die App läuft als ein Cloudflare Worker (API + App) mit D1 (Datenbank) und R2 (Fotos). Der kostenlose
Workers-Plan reicht für den Eigengebrauch. Alle Befehle im Projektordner ausführen.

## Einmalig einrichten

1. **Anmelden** (öffnet den Browser):

   ```bash
   npx wrangler login
   ```

2. **Datenbank anlegen** und die ausgegebene `database_id` in `wrangler.jsonc` beim Binding `DB` eintragen
   (die dort stehende gehört zur Instanz des Autors und funktioniert nur in dessen Konto):

   ```bash
   npx wrangler d1 create inventory
   ```

3. **Bucket für Fotos anlegen:**

   ```bash
   npx wrangler r2 bucket create inventory-images
   ```

4. **Secrets setzen.** Wrangler fragt den Wert ab; er landet nur bei Cloudflare, nicht im Repo. Existiert
   der Worker noch nicht, bietet Wrangler an, ihn anzulegen – mit „Ja“ bestätigen.

   ```bash
   npx wrangler secret put APP_PASSWORD   # dein erstes Login-Passwort (später in der App änderbar)
   npx wrangler secret put SESSION_SECRET # langer Zufallswert, signiert die Anmeldung der Geräte
   ```

   Einen Zufallswert erzeugen: `node -e "console.log(crypto.randomBytes(32).toString('base64url'))"`.
   Beide Secrets sind Pflicht (`secrets.required` in `wrangler.jsonc`); ohne sie bricht `wrangler deploy`
   ab. `SESSION_SECRET` braucht mindestens 32 Zeichen und muss nirgends eingetippt werden – nicht
   aufbewahren ist in Ordnung, ein neuer Wert meldet nur alle Geräte ab.

5. **Veröffentlichen.** Eigene Akzentfarbe vorher in `app.config.ts` wählen, siehe
   [README](../README.md#anpassen).

   ```bash
   npm run deploy
   ```

   Das baut die App, legt die Tabellen an (Migrationen, Wrangler fragt einmal nach) und veröffentlicht sie.
   Wrangler zeigt die Adresse, z. B. `https://inventory-app.<dein-name>.workers.dev`. Die Datenbank ist
   leer; die lokalen Beispieldaten werden nicht hochgeladen.

6. **Token für Skripte und KI-Agenten (optional):** in der App unter **Mehr → Für Skripte und KI-Agenten →
   Neu**. Das Token wird nur einmal angezeigt. Agenten bekommen es als Umgebungsvariable `INV_TOKEN` und dazu
   die Anleitung [AGENT.md](AGENT.md).

## Adresse für die QR-Etiketten festlegen

Die QR-Codes enthalten die volle Adresse (`…/item/12`). **Vor dem ersten Etikettendruck** entscheiden,
unter welcher Adresse die App dauerhaft läuft:

- Bleibt es bei `*.workers.dev`, ist nichts zu tun: Die Etiketten nehmen die Adresse der App.
- Mit eigener Domain (Cloudflare-Dashboard → Workers → `inventory-app` → Einstellungen → Domains) in
  `wrangler.jsonc` `"PUBLIC_BASE_URL": "https://inventar.deine-domain.de"` setzen und neu deployen. Dann
  zeigen alle Etiketten auf diese Adresse, egal von wo aus gedruckt wird.

Die App erkennt gescannte Etiketten unabhängig vom Host. Ein Wechsel der Adresse macht alte Etiketten
also nicht unbrauchbar, solange du sie mit dem Scanner der App liest.

## Auf dem Android-Handy installieren

1. Adresse in Chrome öffnen und mit Passwort/PIN anmelden. Das Gerät bleibt angemeldet, solange du es
   mindestens alle 180 Tage benutzt.
2. Chrome-Menü → **App installieren** (oder „Zum Startbildschirm hinzufügen“).
3. Lange auf das Symbol drücken: Kurzbefehle „Scannen“ und „Neues Teil“.

Offline zeigt die App den zuletzt geladenen Stand (Liste, Details, Fotos). Ändern geht nur mit Verbindung.

## Updates

Am einfachsten über ein Release (siehe unten): Tag pushen, GitHub Actions spielt die Migrationen ein und deployt.
Von Hand geht es so:

```bash
npm run deploy
```

Der Befehl baut, spielt ausstehende Migrationen remote ein und veröffentlicht erst dann den neuen Code. Stehen
Migrationen aus, fragt Wrangler einmal „About to apply … continue?“: mit Enter bzw. `y` bestätigen. Schlägt
der Build fehl, bleibt die Datenbank unverändert. Nur migrieren, ohne zu deployen: `npm run db:migrate:remote`.
Offene Apps zeigen danach „Neue Version verfügbar – Neu laden“.

**Einmalig beim Update auf die gehärtete Anmeldung und die Kosten (2026-12-12):** vor dem Deploy das neue
Secret setzen; die Migrationen `0005_app_password` und `0006_item_price` spielt `npm run deploy` mit ein.
Danach sind alle Geräte abgemeldet und melden sich einmal neu an.

```bash
npx wrangler secret put SESSION_SECRET
npm run deploy
```

**Einmalig beim Update auf API-Tokens in der App (2026-12-12):** Die Migration `0008_api_tokens` spielt
`npm run deploy` mit ein. Das bisherige Secret `API_TOKEN` ist nicht mehr Pflicht, gilt aber weiter, solange
es gesetzt ist. Die Druckwarteschlange liest damit die Filamente (`INVENTORY_API_TOKEN`). Umstieg:

1. In der App unter **Mehr → Für Skripte und KI-Agenten** ein Token „Druckwarteschlange“ anlegen.
2. Im Ordner der Druckwarteschlange `npx wrangler secret put INVENTORY_API_TOKEN` mit diesem Token. Dort ist
   kein neuer Deploy nötig, Secrets gelten sofort.
3. Prüfen, dass die Filamentauswahl dort noch funktioniert, dann hier `npx wrangler secret delete API_TOKEN`.

## Releases (automatisch per Tag)

Jeder Tag `v*`, der nach GitHub gepusht wird, startet `.github/workflows/release.yml`: Version prüfen, Formatierung
und Tests, D1-Migrationen einspielen, bauen und auf Cloudflare deployen, danach ein GitHub-Release mit der
Tag-Nachricht anlegen. Schlägt ein Schritt fehl, wird nicht deployt und es entsteht kein Release. Den Fortschritt
zeigt der Reiter **Actions** im Repo (oder `gh run watch`).

### Einmalig: Cloudflare-Zugang als GitHub-Secret

1. **API-Token erstellen:** Cloudflare-Dashboard → oben rechts Profil → **API Tokens** → **Create Token** →
   Vorlage **„Edit Cloudflare Workers“** → **Use template**. Unter *Permissions* mit **+ Add more** die Zeile
   **Account · D1 · Edit** ergänzen (für die Migrationen). Bei *Account Resources* dein Konto wählen, bei
   *Zone Resources* „All zones“. **Continue to summary** → **Create Token** und den Token kopieren – Cloudflare
   zeigt ihn nur einmal. Derselbe Token kann auch die Druckwarteschlange deployen, wenn beide im selben Konto
   liegen.
2. **Account-ID nachsehen:** `npx wrangler whoami` (Spalte „Account ID“) oder im Dashboard unter
   **Workers & Pages** rechts.
3. **Bei GitHub hinterlegen:** Repo → **Settings** → **Secrets and variables** → **Actions** →
   **New repository secret**, zweimal: `CLOUDFLARE_API_TOKEN` (der Token) und `CLOUDFLARE_ACCOUNT_ID` (die ID).
   Alternativ im Projektordner – `gh` fragt den Wert verdeckt ab:

   ```bash
   gh secret set CLOUDFLARE_API_TOKEN
   gh secret set CLOUDFLARE_ACCOUNT_ID
   ```

**Eigene Sprache, Namen oder Farbe** (wie in `app.config.local.json`, siehe README „Anpassen“): Repo →
**Settings** → **Secrets and variables** → **Actions** → Reiter **Variables** → **New repository variable**
`APP_CONFIG_JSON` mit dem JSON, z. B. `{"language": "de", "shortName": "Werkstatt"}`. Ohne Variable gelten die
Werte aus `app.config.ts` (Standardsprache Englisch). Oder im Projektordner:
`gh variable set APP_CONFIG_JSON --body '{"language": "de", "shortName": "Werkstatt"}'`. Wer die Instanz bisher
auf Deutsch betrieben hat, setzt `"language": "de"` vor dem ersten Release mit Mehrsprachigkeit, sonst ist die
App danach für Konten ohne eigene Wahl Englisch.

Der Token hat nur die Rechte der Vorlage plus D1, also z. B. keinen Zugriff auf DNS oder Abrechnung. Geht er verloren
oder wird er nicht mehr gebraucht, im Dashboard unter **API Tokens** löschen (und bei Bedarf neu anlegen).
Forks bekommen die Secrets nicht – deren Tags deployen nirgendwohin. Die Worker-Secrets (`APP_PASSWORD`,
`SESSION_SECRET`) bleiben bei Cloudflare; der Workflow braucht sie nicht, `wrangler deploy` prüft nur, dass sie
gesetzt sind.

### Release erstellen

Die Version in `package.json` muss zum Tag passen, sonst bricht der Workflow ab:

```bash
npm version 1.1.0 --no-git-tag-version          # package.json + package-lock.json
git commit -am "chore: Version 1.1.0"
git tag -a v1.1.0 -m "Kurze Beschreibung der Änderungen"
git push origin main v1.1.0
```

Neue Migrationen spielt der Workflow vor dem Deploy ein; Migrationen, die Daten löschen, vorher prüfen.

## Passwort ändern und zurücksetzen

- **Ändern:** in der App unter **Mehr → Konto → Passwort ändern** (aktuelles Passwort nötig). Das neue gilt
  sofort, alle anderen Geräte sind abgemeldet. Empfehlung: lieber vier zufällige Wörter als eine PIN – das
  Gerät bleibt ohnehin angemeldet.
- **Vergessen:** `npx wrangler secret put APP_PASSWORD` mit einem **neuen** Wert. Damit gilt wieder das
  Secret, das in der App gesetzte Passwort ist verworfen. Derselbe Wert wie bisher setzt nichts zurück.
- **Alle Geräte abmelden, Passwort behalten:** Passwort in der App ändern. Ein neues `SESSION_SECRET` meldet
  ebenfalls alle ab, verwirft aber zusätzlich das in der App gesetzte Passwort (dann gilt `APP_PASSWORD`).
- **Zu viele Fehlversuche:** 5 je Adresse und 20 insgesamt in 15 Minuten, danach 15 Minuten Pause für neue
  Anmeldungen. Angemeldete Geräte arbeiten weiter.

## Handy-Test vor dem Deploy (optional)

Kamera und Installation brauchen HTTPS. Ein Cloudflare-Quick-Tunnel macht den lokalen Dev-Server über eine
zufällige `https://….trycloudflare.com`-Adresse erreichbar (`vite.config.ts` erlaubt diese Hosts):

```bash
npx cloudflared tunnel --url http://localhost:5173
```

**Achtung:** Lokal ist die Anmeldung meist abgeschaltet (`AUTH_DISABLED=true`). Solange der Tunnel läuft,
kann jeder mit der Adresse dein lokales Inventar sehen und ändern. Nur kurz nutzen oder vorher in
`.dev.vars` `AUTH_DISABLED` entfernen und `APP_PASSWORD` setzen. Einfacher ist meist, direkt die
veröffentlichte Version zu testen.

## Lokal wie in Produktion testen

```bash
npm run preview
```

Startet den Produktions-Build lokal (mit Service Worker). Hier ist die Anmeldung immer aktiv:
`APP_PASSWORD` und `SESSION_SECRET` müssen in `.dev.vars` stehen (siehe `.dev.vars.example`). API-Tokens legst
du dort in der App an.

## Backups

Drei Wege, alle im Gratis-Tarif:

1. **Automatisch jede Woche:** Sonntags um 03:00 UTC sichert ein Cron-Trigger den kompletten Stand als
   JSON in den R2-Bucket (`backups/inventar-<Zeitpunkt>.json`). Die neuesten 5 bleiben, also gut ein Monat.
   In der App unter **Mehr → Backups** stehen die Liste, die Downloads und „Jetzt sichern“. Jeder Lauf
   schreibt eine Zeile ins Worker-Log („Backup … gespeichert“).
2. **D1 Time Travel:** Cloudflare kann die Datenbank auf jede Minute der letzten 7 Tage zurücksetzen. Das
   ist automatisch aktiv. Achtung: Es setzt die ganze Datenbank zurück, spätere Änderungen gehen verloren.
   Wrangler nennt dabei ein Bookmark, mit dem sich das Zurücksetzen wieder rückgängig machen lässt.

   ```bash
   npx wrangler d1 time-travel info inventory
   npx wrangler d1 time-travel restore inventory --timestamp=2026-12-14T08:00:00Z
   ```

3. **Von Hand:** **Mehr → Aktuellen Stand herunterladen** oder per API:

   ```bash
   curl -OJ -H "Authorization: Bearer $INV_TOKEN" https://inventory-app.<dein-name>.workers.dev/api/export
   ```

Die Fotos liegen im R2-Bucket `inventory-images` und sind in keinem JSON-Backup enthalten; ein gelöschtes
Foto ist weg. Ein JSON-Backup wieder einspielen geht noch nicht (Import steht in docs/PLAN.md unter „Nach dem
MVP“); für die letzten 7 Tage ist Time Travel der Weg.

## Fehlersuche

| Meldung | Ursache |
|---|---|
| `APP_PASSWORD ist nicht gesetzt` oder `SESSION_SECRET ist nicht gesetzt` / `zu kurz` (503) | Secret fehlt oder hat weniger als 32 Zeichen: Schritt 4 |
| `no such table: app_password` (500 nach dem Anmelden) | Migration 0005 fehlt: Schritt 5 |
| `no such column: i.price` (500 bei Teilen) | Migration 0006 fehlt: Schritt 5 |
| „Zu viele Fehlversuche“ trotz richtigem Passwort | Sperre je Adresse oder über alle Adressen: 15 Minuten warten |
| `Missing required secrets` beim Deploy | Secret fehlt: Schritt 4 |
| `no such table: items` | Migrationen fehlen: Schritt 5 |
| Login klappt, aber sofort wieder abgemeldet | Seite über `http://` statt `https://` geöffnet (Cookie ist `Secure`) |
| Kamera startet nicht | Kein HTTPS oder Kamerazugriff in den Website-Einstellungen verweigert |

Logs: Cloudflare-Dashboard → Workers → `inventory-app` → Logs (Observability ist eingeschaltet).
