# Deploy – Druckwarteschlange auf Cloudflare

Die App läuft als ein Cloudflare Worker (API + App) mit D1 (Datenbank) und R2 (Dateien). Der kostenlose
Workers-Plan reicht für eine Freundesgruppe. Alle Befehle im Projektordner ausführen. Secrets braucht die App
keine: Nutzer und PINs stehen in D1, die Schlüssel für Push-Benachrichtigungen erzeugt sie beim ersten Bedarf
selbst. Nur für die Anbindung an die Inventar-App kann ein Token dazukommen (siehe unten).

## Einmalig einrichten

1. **Anmelden** (öffnet den Browser):

   ```bash
   npx wrangler login
   ```

2. **Datenbank anlegen** und die ausgegebene `database_id` in `wrangler.jsonc` beim Binding `DB` statt
   `local-placeholder` eintragen. Die Frage, ob Wrangler die Konfiguration selbst ergänzen soll, mit **Nein**
   beantworten: Es würde einen zweiten Eintrag anhängen, statt den Platzhalter zu ersetzen.

   ```bash
   npx wrangler d1 create printqueue
   ```

3. **Bucket für Dateien anlegen** (R2 muss im Cloudflare-Dashboard einmal aktiviert sein). Auch hier die Frage
   nach dem Ergänzen der Konfiguration mit **Nein** beantworten, `FILES` steht schon in `wrangler.jsonc`:

   ```bash
   npx wrangler r2 bucket create printqueue-files
   ```

4. **Tabellen anlegen:**

   ```bash
   npx wrangler d1 migrations apply printqueue --remote
   ```

5. **Ersten Admin anlegen.** Das Skript fragt die PIN bzw. das Passwort verdeckt ab (für Admins mindestens
   8 Zeichen):

   ```bash
   npm run user:create -- --name "Dein Name" --admin --remote
   ```

6. **Veröffentlichen.** Ohne Inventar-App vorher in `wrangler.jsonc` den Block `services` löschen und
   `INVENTORY_URL` leeren – sonst sucht Wrangler den Worker `inventory-app` im Konto und bricht ab. Eigene
   Akzentfarbe: siehe [README](../README.md#anpassen).

   ```bash
   npm run deploy
   ```

   Wrangler zeigt die Adresse, z. B. `https://printing-queue-app.<dein-name>.workers.dev`. Die lokalen
   Beispieldaten werden nicht hochgeladen.

7. **Filament aus der Inventar-App (optional)** – siehe [Inventar-App anbinden](#inventar-app-anbinden).

8. **Freunde einladen:** In der App anmelden → **Nutzer** → **Neu**. Name eingeben, PIN per „Zufall“ erzeugen,
   „Zugang anlegen“ und die angezeigten Zugangsdaten (Adresse, Name, PIN) weitergeben.

Eigene Domain: Cloudflare-Dashboard → Workers → `printing-queue-app` → Einstellungen → Domains.

## Inventar-App anbinden

Die Filamentauswahl zeigt dann die vorrätigen Spulen mit Farbe, Rest und Preis je kg, und beim Fertigmelden lässt
sich der Verbrauch direkt von der Spule abziehen. Ohne Anbindung funktioniert alles mit typischen Preisen.

Den Code der Inventar-App gibt es als Git-Submodul unter `inventory-app/` (`git submodule update --init`); wie sie
eingerichtet und deployt wird, steht dort in `docs/DEPLOY.md`.

Der Service Binding `INVENTORY` auf den Worker `inventory-app` steht schon in `wrangler.jsonc` (zwei Worker im
selben Konto erreichen sich über `workers.dev` nicht per normalem Abruf, Fehler 1042). Heißt der Inventar-Worker
anders, dort `service` anpassen. Voraussetzung: Die Inventar-App ist im selben Cloudflare-Konto deployt.

1. **Adresse eintragen:** In `wrangler.jsonc` unter `vars`:
   `"INVENTORY_URL": "https://inventory-app.<dein-name>.workers.dev"` (ohne `/` am Ende).
2. **Token:** Das `API_TOKEN` der Inventar-App als Secret hinterlegen. Cloudflare zeigt Secrets nicht wieder an:
   Ist der Wert verloren, in der Inventar-App ein neues setzen (ersetzt das alte, Skripte mit dem alten Token
   brauchen dann das neue):

   ```bash
   # nur falls nötig, im Ordner der Inventar-App:
   node -e "console.log(crypto.randomBytes(32).toString('base64url'))"
   npx wrangler secret put API_TOKEN
   # in diesem Projektordner, denselben Wert einfügen:
   npx wrangler secret put INVENTORY_API_TOKEN
   ```

3. **`npm run deploy`.** In der Ausgabe stehen unter den Bindings `env.INVENTORY (inventory-app)` und
   `env.INVENTORY_URL`.
4. **Prüfen:** Neuer Auftrag → 3D-Druck → Bei „Material“ stehen nur Materialien, die vorrätig sind, und die
   Farb-Vorschläge passen zum gewählten Material (Änderungen im Inventar nach spätestens 1 Minute). Der Button
   „Vorhandene Filamentrolle wählen“ öffnet die Liste aller Spulen mit Rest über 0 g; eine gewählte Spule ersetzt
   Material und Farbe und zeigt unter der Preisschätzung ihr Foto aus dem Inventar (falls dort eins hinterlegt ist).
   Abziehen: Als Admin im Auftrag „Abholbereit“ wählen, Spule und Gramm prüfen, „Vom Inventar abziehen“.

Preise je kg kommen aus dem Spulenpreis der Inventar-App (Feld „Preis“, ab deren Migration `0006`); ohne Preis
rechnet die App mit typischen Marktpreisen.

Lokal: `.dev.vars.example` nach `.dev.vars` kopieren. Die Inventar-App läuft auf Port 5173, diese auf 5174;
an `localhost` geht die App direkt, nicht über den Service Binding.

## Auf dem Handy installieren

1. Adresse in Chrome (Android) bzw. Safari (iPhone) öffnen und anmelden. Das Gerät bleibt angemeldet, solange
   es mindestens alle 180 Tage benutzt wird.
2. Android: Chrome-Menü → **App installieren**. iPhone: Teilen → **Zum Home-Bildschirm**.
3. Lange auf das Symbol drücken (Android): Kurzbefehl „Neuer Auftrag“.
4. **Benachrichtigungen:** In der App unter **Mehr › Benachrichtigungen** einschalten (oder über den Hinweis auf
   „Meine Aufträge“) und mit „Testnachricht schicken“ prüfen. Auf dem iPhone geht das nur in der installierten
   App (iOS 16.4 oder neuer), nicht im normalen Safari-Tab. Benachrichtigt wird bei Statuswechseln, neuen
   Nachrichten und (Admins) neuen Aufträgen.

## Updates

Am einfachsten über ein Release (siehe unten): Tag pushen, GitHub Actions spielt die Migrationen ein und deployt.
Von Hand geht es so:

```bash
npm run deploy
```

Offene Apps zeigen danach „Neue Version verfügbar – Neu laden“. Neue Migrationen **vorher** einspielen:

```bash
npx wrangler d1 migrations apply printqueue --remote
npm run deploy
```

Version 2 (Verlauf, Push, API-Tokens, Filament, Aufbewahrungsfrist) bringt Migration `0002`: Sie macht aus den
bisherigen Admin-Nachrichten den ersten Eintrag im Verlauf. Der tägliche Cron-Trigger wird mit dem Deploy aktiv.
Migration `0003` (nachrangige API-Aufträge) ergänzt die Spalte `jobs.via_api`; bestehende Aufträge gelten als
App-Aufträge. Ohne sie schlägt jede Auftragsabfrage der neuen Version fehl – also unbedingt vor dem Deploy.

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
   zeigt ihn nur einmal.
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
`APP_CONFIG_JSON` mit dem JSON, z. B. `{"language": "de", "shortName": "Mein Drucker"}`. Ohne Variable gelten die
Werte aus `app.config.ts` (Standardsprache Englisch). Oder im Projektordner:
`gh variable set APP_CONFIG_JSON --body '{"language": "de", "shortName": "Mein Drucker"}'`.

Der Token hat nur die Rechte der Vorlage plus D1, also z. B. keinen Zugriff auf DNS oder Abrechnung. Geht er verloren
oder wird er nicht mehr gebraucht, im Dashboard unter **API Tokens** löschen (und bei Bedarf neu anlegen).
Forks bekommen die Secrets nicht – deren Tags deployen nirgendwohin.

### Release erstellen

Die Version in `package.json` muss zum Tag passen, sonst bricht der Workflow ab:

```bash
npm version 1.1.0 --no-git-tag-version          # package.json + package-lock.json
git commit -am "chore: Version 1.1.0"
git tag -a v1.1.0 -m "Kurze Beschreibung der Änderungen"
git push origin main v1.1.0
```

Neue Migrationen spielt der Workflow vor dem Deploy ein; Migrationen, die Daten löschen, vorher prüfen.

## Admin-PIN vergessen

```bash
npm run user:create -- --name "Dein Name" --admin --remote
```

Setzt die PIN neu, aktiviert das Konto, hebt eine Login-Sperre des Namens auf und meldet alle Geräte dieser
Person ab.

## Handy-Test vor dem Deploy (optional)

Ein Cloudflare-Quick-Tunnel macht den lokalen Dev-Server über eine zufällige `https://….trycloudflare.com`-Adresse
erreichbar (`vite.config.ts` erlaubt diese Hosts):

```bash
npx cloudflared tunnel --url http://localhost:5174
```

Lokal gelten die Seed-Zugänge aus `db/seed.sql` (z. B. Admin / 1234). Solange der Tunnel läuft, kann sich jeder
mit der Adresse damit anmelden – nur kurz nutzen.

## Daten und Speicher

- **Aufbewahrung:** Ein täglicher Cron-Trigger (3:30 UTC) löscht die Dateien abgeholter und abgelehnter Aufträge
  nach 90 Tagen. Die Aufträge selbst bleiben mit Verlauf dauerhaft im Archiv. Von Hand: im Auftrag „Dateien jetzt
  löschen“ oder unter **Mehr › Speicher & Backups**.
- **Backups:** Sonntags legt derselbe Cron-Lauf ein JSON-Backup (Nutzer ohne PINs, Aufträge, Verlauf; keine
  Dateien) in R2 unter `backups/` ab, die neuesten 5 bleiben. Liste, Download und „Jetzt sichern“ unter
  **Mehr › Speicher & Backups**. Lokal auslösen: `POST http://localhost:5174/cdn-cgi/local/explorer/api/local/scheduled?worker=printing-queue-app`
  mit Body `{"cron":"30 3 * * *"}`.
- **D1 Time Travel:** Cloudflare kann die Datenbank auf jede Minute der letzten 7 Tage zurücksetzen
  (`npx wrangler d1 time-travel restore printqueue --timestamp=…`). Achtung: setzt die ganze DB zurück.
- **R2:** Im Gratis-Tarif 10 GB. STL-Dateien können groß sein (bis 50 MB je Datei).

## Fehlersuche

| Meldung | Ursache |
|---|---|
| Login-Seite zeigt „Noch kein Zugang angelegt“ | Schritt 5 fehlt |
| `no such table: users` | Migrationen fehlen: Schritt 4 |
| `databaseId => Invalid uuid` bei Schritt 4 | In `wrangler.jsonc` steht beim Binding `DB` noch `local-placeholder`. Echte ID dort eintragen und von Wrangler angehängte Zusatzeinträge (`"remote": true`) löschen |
| Login klappt, aber sofort wieder abgemeldet | Seite über `http://` statt `https://` geöffnet (Cookie ist `Secure`; lokal ist `localhost` erlaubt) |
| „Zu viele Fehlversuche“ | 5 falsche PINs je Name oder 10 je Adresse in 15 Minuten, 20 je Name in 24 Stunden oder 30 insgesamt in 15 Minuten. Bestehende Anmeldungen laufen weiter. Sofort entsperren: Admin vergibt eine neue PIN (bzw. `npm run user:create` für den Admin) |
| „Vorhandene Filamentrolle wählen“ fehlt, alle Materialien statt nur der vorrätigen | `INVENTORY_URL` leer, Inventar-App nicht erreichbar (Service Binding?) oder Token falsch (`INVENTORY_API_TOKEN`) – das Formular nennt den Grund. Spulen mit 0 g Rest werden nicht angezeigt |
| Keine Benachrichtigungen | Unter Mehr › Benachrichtigungen ein-/ausschalten, Testnachricht schicken; iPhone nur als installierte App |
| Upload bricht bei großen Dateien ab | Limit 50 MB je 3D-Modell, 25 MB je PDF |

Logs: Cloudflare-Dashboard → Workers → `printing-queue-app` → Logs (Observability ist eingeschaltet).
