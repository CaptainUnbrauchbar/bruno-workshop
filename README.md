# Druckwarteschlange

[![CI](https://github.com/CaptainUnbrauchbar/printing-queue-app/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/CaptainUnbrauchbar/printing-queue-app/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/CaptainUnbrauchbar/printing-queue-app?label=Release)](https://github.com/CaptainUnbrauchbar/printing-queue-app/releases)
[![Lizenz: MIT](https://img.shields.io/badge/Lizenz-MIT-blue.svg)](LICENSE)
[![Node.js ≥ 24](https://img.shields.io/badge/Node.js-%E2%89%A5%2024-5fa04e?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-f38020?logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/workers/)
[![TypeScript strict](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)](tsconfig.base.json)
[![KI-unterstützt: Claude Code](https://img.shields.io/badge/KI--unterst%C3%BCtzt-Claude%20Code-d97757?logo=claude&logoColor=white)](#ki-hinweis)

Mobile-first Web-App (PWA) für Druckaufträge an einen 3D-Drucker und einen Papierdrucker. Freunde melden sich
mit Name und PIN an, reichen Aufträge ein und sehen ihren Platz in der Warteschlange; der Admin druckt, meldet
fertig und verwaltet die Zugänge. Die Oberfläche gibt es auf Englisch und Deutsch; jede Person wählt ihre Sprache
im Konto, Push-Nachrichten kommen in dieser Sprache.

Läuft als ein einziger Cloudflare Worker (API + App) mit D1 als Datenbank und R2 für Dateien – im kostenlosen
Tarif.

| Meine Aufträge | Neuer Auftrag | Verlauf | Warteschlange (Admin) |
| :---: | :---: | :---: | :---: |
| <img src="docs/screenshots/meine-auftraege.png" alt="Meine Aufträge mit Platz in der Warteschlange und Hinweis auf einen abholbereiten Auftrag" width="200"> | <img src="docs/screenshots/neuer-auftrag.png" alt="Neuer Auftrag mit hochgeladenem 3D-Modell, vorrätigen Materialien und Kostenschätzung" width="200"> | <img src="docs/screenshots/verlauf.png" alt="Verlauf eines Auftrags mit Nachrichten zwischen Admin und Besteller, dunkles Design" width="200"> | <img src="docs/screenshots/warteschlange.png" alt="Warteschlange des Admins mit Schnellaktionen, dunkles Design" width="200"> |

## Funktionen

- **Aufträge** für 3D- und Papierdruck mit Beschreibung, Links, Wunschtermin und Dateien (STL/3MF/OBJ/STEP,
  Fotos, PDFs), je Drucker eine eigene Warteschlange mit Platzanzeige
- **3D-Vorschau** der Modelle im Browser (three.js), Volumen und Maße für die Filamentschätzung
- **Filament aus der Inventar-App**: nur vorrätige Materialien und Farben zur Auswahl, gezielte Rollenwahl mit
  Foto, Kostenschätzung und Abzug des Verbrauchs beim Fertigmelden
- **Verlauf** je Auftrag mit Nachrichten und Statuswechseln, **Web-Push-Benachrichtigungen** (ohne Bibliothek)
- **API-Tokens** für Skripte und KI-Agenten; so eingereichte Aufträge sind nachrangig
- **Zweisprachig** (Englisch, Deutsch): Standardsprache je Instanz, eigene Wahl je Konto, Fehlermeldungen der API
  nach `Accept-Language`
- **Admin**: Status, Reihenfolge, Zugänge, Speicherübersicht, Export und wöchentliche Backups
- **Aufbewahrung**: Dateien abgeschlossener Aufträge werden nach 90 Tagen automatisch gelöscht
- Login mit Name + PIN, Sessions in D1, gestaffelte Login-Sperre gegen Durchprobieren
- Installierbar als App, Hell/Dunkel, Akzentfarbe wählbar, lesend auch offline

## Technik

Cloudflare Workers + Static Assets · [Hono](https://hono.dev) mit zod-OpenAPI · D1 (SQLite) · R2 · React 19 ·
React Router · TanStack Query · Tailwind CSS 4 · Vite mit `@cloudflare/vite-plugin` · Vitest (Node und workerd)

## Lokal starten

Voraussetzungen: Node.js 24 oder neuer (entwickelt mit Node 26) und npm. Ein Cloudflare-Konto braucht es nur
zum Deployen.

```bash
npm install
npm run db:reset   # lokale D1 anlegen, migrieren, Beispieldaten einspielen
npm run dev        # http://localhost:5174
```

Zugänge der Beispieldaten: **Admin / 1234**, Max / 1111, Lea / 2222 (Tom / 3333 ist deaktiviert).

### Inventar-App (optional)

Die Filamentauswahl kann vorrätige Spulen, Preise und Fotos aus der
[Inventar-App](https://github.com/CaptainUnbrauchbar/inventory-app) lesen und beim Fertigmelden den Verbrauch
abziehen. Sie ist als Git-Submodul unter `inventory-app/` eingebunden und wird nur auf Wunsch mitgeladen:

```bash
git clone --recurse-submodules https://github.com/CaptainUnbrauchbar/printing-queue-app.git
# oder in einem bestehenden Klon:
git submodule update --init
```

Die Inventar-App nach ihrer eigenen Anleitung starten (läuft auf Port 5173), dann hier `.dev.vars.example` nach
`.dev.vars` kopieren und ausfüllen. Ohne Inventar-App funktioniert alles mit den üblichen Materialien und typischen
Preisen. Anbindung im Deploy: [docs/DEPLOY.md](docs/DEPLOY.md#inventar-app-anbinden).

## Anpassen

Einstellungen für die eigene Instanz stehen in [`app.config.ts`](app.config.ts) im Hauptverzeichnis:

```ts
const config: AppConfig = {
  language: 'en', // Standardsprache: 'en' (English) oder 'de' (Deutsch)
  // appName: 'Print Queue', // Browser-Tab, Kopfzeile, Anmeldung, Installationsdialog
  // shortName: 'Print', // Name unter dem App-Icon auf dem Homescreen
  // queueTitle: 'Queue', // Überschrift der Warteschlange (Admin)
  accentColor: 'amber', // Akzentfarbe
};
```

- **`language`** – Standardsprache der Instanz: vor der Anmeldung, für alle, die im Konto (Mehr › Konto › Sprache)
  nichts anderes wählen, für Push-Nachrichten an sie und für Fehlermeldungen an Skripte ohne `Accept-Language`.
  Datumsangaben stehen in beiden Sprachen als TT-MM-JJJJ.
- **Namen** – optional. Weggelassen folgen sie der Sprache („Print Queue“ / „Druckwarteschlange“, „Print“ /
  „Drucken“, „Queue“ / „Warteschlange“); gesetzt gelten sie fest in jeder Sprache. `shortName` am besten höchstens
  etwa 12 Zeichen, sonst kürzt das Handy ihn. Titel, Name und Beschreibung im Installationsdialog (Manifest) und in
  `index.html` kommen aus der Standardsprache.
- **`accentColor`** – Akzentfarbe für Buttons, Auswahl, Hervorhebungen und das App-Icon. Erlaubt sind die bunten
  Farben der [Tailwind-Palette](https://tailwindcss.com/docs/colors): `red`, `orange`, `amber` (Standard, Gelb),
  `yellow`, `lime`, `green`, `emerald`, `teal`, `cyan`, `sky`, `blue`, `indigo`, `violet`, `purple`, `fuchsia`,
  `pink`, `rose`. Die Statusfarben (im Druck blau, abholbereit grün, abgelehnt rot) und gelbe Warnhinweise bleiben
  unabhängig davon gleich. Für das App-Icon (Homescreen, Favicon) danach einmal `npm run pwa-assets` ausführen und
  die neuen Icons in `public/` committen.

**Eigene Werte, die nicht ins Repo sollen** (etwa persönliche Namen), kommen in eine Datei `app.config.local.json`
neben `app.config.ts`. Sie ist in `.gitignore` eingetragen und überschreibt nur die angegebenen Felder:

```json
{ "language": "de", "shortName": "Mein Drucker", "queueTitle": "Druckerei bei Tom" }
```

Beim Release über GitHub Actions gibt es die Datei nicht; dort übernimmt die GitHub-Variable `APP_CONFIG_JSON` mit
demselben Inhalt diese Rolle (siehe [docs/DEPLOY.md](docs/DEPLOY.md#releases-automatisch-per-tag)).

Änderungen gelten ab dem nächsten Build bzw. Deploy; `npm run dev` startet bei Änderungen an `app.config.ts` von
selbst neu, nach Änderungen an `app.config.local.json` einmal neu starten. Ein unbekannter Farbname, ein Tippfehler
im Feldnamen, eine unbekannte Sprache oder ein leerer Name bricht den Build mit einer Erklärung ab.

## Befehle

| Befehl | |
| --- | --- |
| `npm run dev` | Vite + Worker lokal (wendet vorher ausstehende Migrationen an) |
| `npm run db:reset` | Lokale DB und Dateien zurücksetzen (Dev-Server vorher beenden) |
| `npm run typecheck` | TypeScript für Shared, Client, Worker und Tests |
| `npm run test` | Unit-Tests (Node) und API-Tests (workerd mit lokaler D1/R2) |
| `npm run format` / `format:check` | Prettier anwenden bzw. prüfen |
| `npm run build` / `preview` | Produktions-Build, lokal wie in Produktion (mit Service Worker) |
| `npm run deploy` | Build + `wrangler deploy` |
| `npm run pwa-assets` | App-Icons in der Akzentfarbe aus `app.config.ts` neu erzeugen |
| `npm run user:create -- --name "…" --admin [--remote]` | Admin anlegen oder PIN zurücksetzen |

## Dokumentation

- [docs/DEPLOY.md](docs/DEPLOY.md) – Ersteinrichtung auf Cloudflare, Inventar-Anbindung, Releases per Tag, Updates,
  Fehlerhilfe
- [docs/API.md](docs/API.md) – API mit curl-Beispielen; vollständig als OpenAPI unter `GET /api/openapi.json`
- [docs/AGENT.md](docs/AGENT.md) – Anleitung zum Weitergeben an KI-Agenten mit API-Token
- [CLAUDE.md](CLAUDE.md) – Architektur, Datenmodell und Konventionen im Detail

## Aufbau

```
src/shared/   zod-Schemas (Validierung, Typen, OpenAPI), Regeln, Materialkatalog – für Client und Worker
src/worker/   Hono-API: routes/ (HTTP) → services/ (Logik + SQL) → D1/R2, dazu Cron für Aufräumen und Backups
src/client/   React-App: pages/, components/, api/ (Queries), lib/ (DOM-freie Logik)
migrations/   D1-Migrationen        db/   Beispieldaten        test/   Unit- und API-Tests
app.config.ts Einstellungen der eigenen Instanz (Namen, Akzentfarbe)
inventory-app/  Inventar-App als Git-Submodul (optional)
```

## KI-Hinweis

Dieses Projekt ist mit Unterstützung von KI entstanden: Große Teile des Codes, der Tests und der Dokumentation
wurden mit [Claude Code](https://claude.com/claude-code) (Anthropic) erstellt, unter Anleitung und Verantwortung
des Maintainers. Automatische Tests und CI sichern das Verhalten ab, trotzdem können Fehler enthalten sein. Prüfe
den Code selbst, bevor du ihn für Wichtiges einsetzt; es gilt der Haftungsausschluss der [MIT-Lizenz](LICENSE).

## Lizenz

[MIT](LICENSE) © 2026 Florian Frankreiter
