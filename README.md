# Werkstatt-Inventar

[![CI](https://github.com/CaptainUnbrauchbar/inventory-app/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/CaptainUnbrauchbar/inventory-app/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/CaptainUnbrauchbar/inventory-app?label=Release)](https://github.com/CaptainUnbrauchbar/inventory-app/releases)
[![Lizenz: MIT](https://img.shields.io/badge/Lizenz-MIT-blue.svg)](LICENSE)
[![Node.js ≥ 24](https://img.shields.io/badge/Node.js-%E2%89%A5%2024-5fa04e?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-f38020?logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/workers/)
[![TypeScript strict](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)](tsconfig.base.json)
[![KI-unterstützt: Claude Code](https://img.shields.io/badge/KI--unterst%C3%BCtzt-Claude%20Code-d97757?logo=claude&logoColor=white)](#ki-hinweis)

Persönliche, mobile-first Web-App (PWA) für Werkstatt-Kleinteile, Mechanik-Bauteile und 3D-Druck-Filamente:
Was liegt wo, wie viel ist noch da, was ist bald leer. Gedacht für eine Person. Die Oberfläche gibt es auf Englisch
(Standard) und Deutsch, umstellbar im Konto.

Läuft als ein einziger Cloudflare Worker (API + App) mit D1 als Datenbank und R2 für Fotos – im kostenlosen
Tarif.

| Inventar | Filament-Spule | Spule bearbeiten | Lagerort |
| :---: | :---: | :---: | :---: |
| <img src="docs/screenshots/inventar.png" alt="Inventarliste mit Schnellknöpfen für die Menge, Hinweis „Bald leer“, Suche und Filtern" width="200"> | <img src="docs/screenshots/filament.png" alt="Filament-Spule mit Restgewicht, Füllstand in der Farbe des Filaments und Eigenschaften" width="200"> | <img src="docs/screenshots/spule-bearbeiten.png" alt="Formular einer Spule mit Kaufpreis, Nenngewicht und Preis je kg, dunkles Design" width="200"> | <img src="docs/screenshots/lagerort.png" alt="Lagerort mit Unterorten und den Teilen darin, dunkles Design" width="200"> |

## Funktionen

- **Teile und Filamente** mit Kategorien, eigenen Feldern je Kategorie (z. B. Gewinde, Länge, Material) und den
  wichtigsten Werten als Chips auf der Karte; Suche über Name, Werte und Ort, Filter für „Bald leer“
- **Bestand** gezählt mit Schnellknöpfen und Mindestbestand oder geschätzt (Wenig/Mittel/Viel) für Kleinteile,
  die man nicht zählt
- **Filament-Spulen wiegen:** Aus dem Bruttogewicht rechnet die App Restgewicht und Füllstand, Leergewichte
  gängiger Hersteller sind hinterlegt. Der Name entsteht aus Material, Zusatz und Farbe („PLA Basic Weiß“)
- **Lagerorte** als Hierarchie Regal › Kiste › Fach
- **Zweisprachig:** Englisch und Deutsch. Die Standardsprache legt `app.config.ts` fest, umstellen geht unter
  Mehr › Konto › Sprache (gilt auf allen Geräten). Auch die API antwortet in der Sprache aus `Accept-Language`
- **Kosten:** Kaufpreis je Teil bzw. Spule, Preis je kg und Wert des Bestands
- **Fotos** (im Browser verkleinert), **QR-Etiketten** für Teile und Orte (A4-Bogen, Etikettendrucker, Mini) und
  ein **QR-Scanner** im Browser
- **Backups:** jeden Sonntag automatisch nach R2 (die letzten 5 bleiben), dazu Export als JSON
- **API-Tokens** für Skripte und KI-Agenten, mit OpenAPI-Beschreibung und einer Anleitung für Agenten
- Anmeldung mit Passwort (in der App änderbar), eigene Geräte bleiben angemeldet, Login-Sperre gegen
  Durchprobieren
- Installierbar als App, Hell/Dunkel, Akzentfarbe wählbar, lesend auch offline

## Technik

Cloudflare Workers + Static Assets · [Hono](https://hono.dev) mit zod-OpenAPI · D1 (SQLite) · R2 · React 19 ·
React Router · TanStack Query · Tailwind CSS 4 · Vite mit `@cloudflare/vite-plugin` · Vitest (Node und workerd)

## Lokal starten

Voraussetzungen: Node.js 24 oder neuer (entwickelt mit Node 26) und npm. Ein Cloudflare-Konto braucht es nur
zum Deployen.

```bash
npm install
cp .dev.vars.example .dev.vars   # lokal ohne Anmeldung (AUTH_DISABLED=true); Windows: copy statt cp
npm run db:reset                 # lokale D1 anlegen, migrieren, Beispieldaten einspielen
npm run dev                      # http://localhost:5173
```

Die Beispieldaten enthalten drei Lagerorte und acht Teile, darunter zwei Filament-Spulen. Mit Anmeldung wie in
Produktion testen: [docs/DEPLOY.md](docs/DEPLOY.md#lokal-wie-in-produktion-testen).

### Druckwarteschlange (optional)

Die [Druckwarteschlange](https://github.com/CaptainUnbrauchbar/printing-queue-app) liest mit einem API-Token aus
dieser App die vorrätigen Filamente, Preise und Fotos und zieht beim Fertigmelden den Verbrauch ab. Das Token
legst du hier unter Mehr › Für Skripte und KI-Agenten an.

## Anpassen

Einstellungen für die eigene Instanz stehen in [`app.config.ts`](app.config.ts) im Hauptverzeichnis:

```ts
const config: AppConfig = {
  language: 'en', // Standardsprache: 'en' (English) oder 'de' (Deutsch)
  // appName: 'Toms Werkstatt', // Browser-Tab, Kopfzeile, Anmeldung, Installationsdialog
  // shortName: 'Werkstatt', // Name unter dem App-Icon auf dem Homescreen
  // inventoryTitle: 'Lager', // Überschrift der Inventarliste (Startseite)
  accentColor: 'amber', // Akzentfarbe
};
```

- **`language`** – Standardsprache der Instanz: vor der Anmeldung, für das Konto, solange es keine eigene Sprache
  gewählt hat, im Manifest der installierten App und für Fehlermeldungen an Skripte und KI-Agenten ohne
  `Accept-Language`. Die Browsersprache spielt keine Rolle. Daten wie Teilenamen, Kategorien und Feldbezeichnungen
  bleiben, wie sie eingegeben wurden; nur die eingebaute Kategorie „Sonstiges“ heißt auf Englisch „Other“. Die
  Beispielkategorien einer neuen Datenbank (Schrauben, Muttern …) sind deutsch und lassen sich umbenennen.
- **Namen** – optional. Ohne eigene Namen heißt die App „Workshop Inventory“ bzw. „Werkstatt-Inventar“, je nach
  Sprache. Eigene Namen gelten in allen Sprachen; `shortName` am besten höchstens etwa 12 Zeichen, sonst kürzt das
  Handy ihn.
- **`accentColor`** – Akzentfarbe für Buttons, Auswahl, Hervorhebungen und das App-Icon. Erlaubt sind die bunten
  Farben der [Tailwind-Palette](https://tailwindcss.com/docs/colors): `red`, `orange`, `amber` (Standard, Gelb),
  `yellow`, `lime`, `green`, `emerald`, `teal`, `cyan`, `sky`, `blue`, `indigo`, `violet`, `purple`, `fuchsia`,
  `pink`, `rose`. Hinweise wie „Bald leer“ (rot), gelbe Warnungen und die Ampel beim geschätzten Bestand bleiben
  unabhängig davon gleich.

Für das App-Icon (Homescreen, Favicon) nach einer neuen Farbe einmal `npm run pwa-assets` ausführen und die neuen
Icons in `public/` committen.

**Eigene Werte, die nicht ins Repo sollen** (etwa persönliche Namen), kommen in eine Datei `app.config.local.json`
neben `app.config.ts`. Sie ist in `.gitignore` eingetragen und überschreibt nur die angegebenen Felder:

```json
{ "language": "de", "appName": "Toms Werkstatt", "shortName": "Werkstatt", "inventoryTitle": "Lager" }
```

Beim Release über GitHub Actions gibt es die Datei nicht; dort übernimmt die GitHub-Variable `APP_CONFIG_JSON` mit
demselben Inhalt diese Rolle (siehe [docs/DEPLOY.md](docs/DEPLOY.md#releases-automatisch-per-tag)).

Änderungen gelten ab dem nächsten Build bzw. Deploy; `npm run dev` startet bei Änderungen an `app.config.ts` von
selbst neu, nach Änderungen an `app.config.local.json` einmal neu starten. Ein unbekannter Farbname, ein Tippfehler
im Feldnamen, eine unbekannte Sprache oder ein leerer Name bricht den Build mit einer Erklärung ab.

Läuft die App unter einer eigenen Domain, gehört deren Adresse als `PUBLIC_BASE_URL` in `wrangler.jsonc`, damit die
QR-Etiketten darauf zeigen ([docs/DEPLOY.md](docs/DEPLOY.md#adresse-für-die-qr-etiketten-festlegen)).

## Befehle

| Befehl | |
| --- | --- |
| `npm run dev` | Vite + Worker lokal (wendet vorher ausstehende Migrationen an) |
| `npm run db:reset` | Lokale DB und Fotos zurücksetzen (Dev-Server vorher beenden) |
| `npm run typecheck` | TypeScript für Shared, Client, Worker und Tests |
| `npm run test` | Unit-Tests (Node) und API-Tests (workerd mit lokaler D1/R2) |
| `npm run format` / `format:check` | Prettier anwenden bzw. prüfen |
| `npm run build` / `preview` | Produktions-Build, lokal wie in Produktion (mit Service Worker und Anmeldung) |
| `npm run deploy` | Build, ausstehende Migrationen remote einspielen, `wrangler deploy` (sonst per Tag `v*`, siehe [Releases](docs/DEPLOY.md#releases-automatisch-per-tag)) |
| `npm run pwa-assets` | App-Icons in der Akzentfarbe aus `app.config.ts` neu erzeugen |

## Dokumentation

- [docs/DEPLOY.md](docs/DEPLOY.md) – Ersteinrichtung auf Cloudflare, Handy, Releases per Tag, Updates, Backups,
  Fehlersuche
- [docs/API.md](docs/API.md) – API mit curl-Beispielen; vollständig als OpenAPI unter `GET /api/openapi.json`
- [docs/AGENT.md](docs/AGENT.md) – Anleitung zum Weitergeben an KI-Agenten mit API-Token
- [docs/PLAN.md](docs/PLAN.md) – Phasenplan mit Entscheidungen, Abnahmen und Abweichungen
- [CLAUDE.md](CLAUDE.md) – Architektur, Datenmodell und Konventionen im Detail

## Aufbau

```
src/shared/   zod-Schemas (Validierung, Typen, OpenAPI), Kategorien, Filament- und Preisrechnung – für Client und Worker
src/worker/   Hono-API: routes/ (HTTP) → services/ (Logik + SQL) → D1/R2, dazu Cron für die Backups
src/client/   React-App: pages/, components/, api/ (Queries), lib/ (DOM-freie Logik)
migrations/   D1-Migrationen        db/   Beispieldaten        test/   Unit- und API-Tests
app.config.ts Einstellungen der eigenen Instanz (Namen, Akzentfarbe)
```

## KI-Hinweis

Dieses Projekt ist mit Unterstützung von KI entstanden: Große Teile des Codes, der Tests und der Dokumentation
wurden mit [Claude Code](https://claude.com/claude-code) (Anthropic) erstellt, unter Anleitung und Verantwortung
des Maintainers. Automatische Tests und CI sichern das Verhalten ab, trotzdem können Fehler enthalten sein. Prüfe
den Code selbst, bevor du ihn für Wichtiges einsetzt; es gilt der Haftungsausschluss der [MIT-Lizenz](LICENSE).

## Lizenz

[MIT](LICENSE) © 2026 Florian Frankreiter
