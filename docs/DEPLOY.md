# Deploy – Werkstatt-Inventar auf Cloudflare

Die App läuft als ein Cloudflare Worker (API + App) mit D1 (Datenbank) und R2 (Fotos). Der kostenlose
Workers-Plan reicht für den Eigengebrauch. Alle Befehle im Projektordner ausführen.

## Einmalig einrichten

1. **Anmelden** (öffnet den Browser):

   ```bash
   npx wrangler login
   ```

2. **Datenbank anlegen** und die ausgegebene `database_id` in `wrangler.jsonc` statt `local-placeholder`
   eintragen:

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
   npx wrangler secret put APP_PASSWORD   # dein Login-Passwort oder deine PIN
   npx wrangler secret put API_TOKEN      # langes Zufalls-Token für Skripte und KI-Agenten
   ```

   Ein Token erzeugen: `node -e "console.log(crypto.randomBytes(24).toString('base64url'))"`.
   Beide Secrets sind Pflicht (`secrets.required` in `wrangler.jsonc`); ohne sie bricht `wrangler deploy` ab.

5. **Tabellen anlegen:**

   ```bash
   npx wrangler d1 migrations apply inventory --remote
   ```

6. **Veröffentlichen:**

   ```bash
   npm run deploy
   ```

   Wrangler zeigt die Adresse, z. B. `https://inventory-app.<dein-name>.workers.dev`. Die Datenbank ist
   leer; die lokalen Beispieldaten werden nicht hochgeladen.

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

```bash
npm run deploy
```

Offene Apps zeigen danach „Neue Version verfügbar – Neu laden“. Neue Migrationen vorher mit
`npx wrangler d1 migrations apply inventory --remote` einspielen.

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
`APP_PASSWORD` und `API_TOKEN` müssen in `.dev.vars` stehen (siehe `.dev.vars.example`).

## Backup

In der App unter **Mehr → Backup herunterladen** oder per API:

```bash
curl -OJ -H "Authorization: Bearer $API_TOKEN" https://inventory-app.<dein-name>.workers.dev/api/export
```

Die Fotos liegen im R2-Bucket `inventory-images` und sind nicht im JSON enthalten.

## Fehlersuche

| Meldung | Ursache |
|---|---|
| `APP_PASSWORD ist nicht gesetzt` (503) | Secret fehlt: Schritt 4 |
| `Missing required secrets` beim Deploy | Secret fehlt: Schritt 4 |
| `no such table: items` | Migrationen fehlen: Schritt 5 |
| Login klappt, aber sofort wieder abgemeldet | Seite über `http://` statt `https://` geöffnet (Cookie ist `Secure`) |
| Kamera startet nicht | Kein HTTPS oder Kamerazugriff in den Website-Einstellungen verweigert |

Logs: Cloudflare-Dashboard → Workers → `inventory-app` → Logs (Observability ist eingeschaltet).
