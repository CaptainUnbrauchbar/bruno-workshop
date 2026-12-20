# bruno workshop

[![CI](https://github.com/CaptainUnbrauchbar/bruno-workshop/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/CaptainUnbrauchbar/bruno-workshop/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/CaptainUnbrauchbar/bruno-workshop?label=Release)](https://github.com/CaptainUnbrauchbar/bruno-workshop/releases)
[![Licence: MIT](https://img.shields.io/badge/Licence-MIT-blue.svg)](LICENSE)
[![Node.js ≥ 24](https://img.shields.io/badge/Node.js-%E2%89%A5%2024-5fa04e?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-f38020?logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/workers/)
[![TypeScript strict](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)](tsconfig.base.json)

Mobile-first web app (PWA) for print jobs on a 3D printer and a paper printer, with a workshop inventory behind
it. Friends sign in with a name and a PIN, submit jobs and see their place in the queue. The admin prints, marks
jobs as done and manages the accounts. Admins also get access to the inventory database: parts and filament spools, what is where,
how much is left and what is running low. The print job form offers exactly the filament that is in stock.

The interface comes in English and German; every person chooses their language in the account, and push notifications arrive in that language.

It runs as a single Cloudflare Worker (API + app) with D1 as the database and R2 for files and photos, everything on the
free plan.

**Jobs – for everyone**

| My jobs | New job | History | Queue (admin) |
| :---: | :---: | :---: | :---: |
| <img src="docs/screenshots/my-jobs.png" alt="My jobs with the place in the queue and a hint about a job that is ready for pickup" width="200"> | <img src="docs/screenshots/new-job.png" alt="New job with an uploaded 3D model, the choice of material with its pros and cons, and a cost estimate" width="200"> | <img src="docs/screenshots/history.png" alt="History of a job with messages between the admin and the person who ordered it, dark theme" width="200"> | <img src="docs/screenshots/queue.png" alt="The admin's queue with quick actions and the navigation of an admin, dark theme" width="200"> |

**Inventory – for admins**

| Inventory | Filament spool | Edit a spool | Location |
| :---: | :---: | :---: | :---: |
| <img src="docs/screenshots/inventory.png" alt="Inventory list with quick buttons for the quantity, the badge “Running low”, search and filters" width="200"> | <img src="docs/screenshots/spool.png" alt="Filament spool with remaining weight, fill level in the colour of the filament and its properties" width="200"> | <img src="docs/screenshots/edit-spool.png" alt="Form of a spool with spool price, nominal weight, price per kg and empty spool weight, dark theme" width="200"> | <img src="docs/screenshots/location.png" alt="Location with its sub-locations and the items in it, dark theme" width="200"> |

The screenshots show the sample data of the repo (`db/seed.sql`), plus a test cube uploaded and two messages
written for the pictures. The names and texts of the sample data are German; the interface around them is the
English one.

## Features

**Jobs**

- **Jobs** for 3D and paper printing with a description, links, a wanted-by date and files (STL/3MF/OBJ/STEP,
  photos, PDFs); one queue per printer, with the place shown
- **3D preview** of the models in the browser (three.js), volume and dimensions for the filament estimate
- **Filament from the inventory**: only the materials and colours in stock to choose from, a specific spool with
  its photo, a cost estimate, and the usage is taken off the spool when the job is marked as done
- **History** per job with messages and status changes, **web push notifications** (without a library)
- **API tokens** for scripts and AI agents; jobs submitted that way have lower priority
- **Retention**: files of finished jobs are deleted automatically after 90 days, the jobs stay in the archive

**Inventory (admins only)**

- **Parts and filaments** with categories, own fields per category (thread, length, material …) and the most
  important values as chips on the card; search across name, values and location, filter for “Running low”
- **Stock** counted with quick buttons and a minimum, or estimated (Low / Medium / High) for small parts nobody
  counts
- **Weighing filament spools:** from the gross weight the app works out the remaining weight and the fill level;
  empty weights of common manufacturers are built in. The name comes from material, variant and colour
  (“PLA Basic Weiß”)
- **Locations** as a tree: shelf › box › compartment
- **Costs:** purchase price per part or spool, price per kg and the value of what is left
- **Photos** (shrunk in the browser), **QR labels** for items and locations (A4 sheet, label printer, mini) and a
  **QR scanner** in the browser
- **Import from a file:** takes an export or backup of this app, or an export of the former inventory app
  (≤ 1.0.0), and keeps every number – printed labels stay valid

**For both**

- **Languages** (English, German): a default language per instance, an own choice per account, error messages of
  the API by `Accept-Language`
- **Admin**: status, order of the queue, accounts, storage overview, export and weekly backups of jobs and
  inventory
- Sign-in with name + PIN, sessions in D1, a staged lock against guessing; admins need a PIN or password of at
  least 8 characters
- Installable as an app, light/dark, accent colour of your choice, readable offline

## Stack

Cloudflare Workers + Static Assets · [Hono](https://hono.dev) with zod-OpenAPI · D1 (SQLite) · R2 · React 19 ·
React Router · TanStack Query · Tailwind CSS 4 · Vite with `@cloudflare/vite-plugin` · Vitest (Node and workerd)

## Run locally

Requirements: Node.js 24 or newer (developed with Node 26) and npm. A Cloudflare account is only needed for
deploying.

```bash
npm install
npm run db:reset   # create the local D1, apply the migrations, load the sample data
npm run dev        # http://localhost:5174
```

Accounts of the sample data: **Admin / 1234**, Max / 1111, Lea / 2222 (Tom / 3333 is deactivated). The sample
data has eight jobs, three locations and eight items, two of them filament spools; the job form therefore offers
PETG and PLA. Without any filament in the inventory it offers the usual materials with typical prices.

Optional: copy `.dev.vars.example` to `.dev.vars` to set `PUBLIC_BASE_URL`, the address printed into the QR
labels – for example the address of your machine in the local network for a test with a phone.

## Configure

The settings of your own instance are in [`app.config.ts`](app.config.ts) in the root folder:

```ts
const config: AppConfig = {
  language: 'en', // default language: 'en' (English) or 'de' (German)
  // appName: 'bruno workshop', // browser tab, header, sign-in, install dialog
  // shortName: 'bruno', // name below the app icon on the home screen
  // queueTitle: 'Queue', // heading of the queue (admin)
  // inventoryTitle: 'Inventory', // heading of the inventory list (admin)
  // adminName: 'Alex', // name of the admin in some texts (job form); left out: “the admin”
  // loginTitle: 'Workshop', // heading of the sign-in page; left out: the app name
  // loginTagline: 'Submit and track print jobs', // line under it; left out: the tagline of the language
  // loginFooter: 'Ask Alex for an account', // small extra line on the sign-in page; left out: none
  accentColor: 'teal', // accent colour
};
```

- **`language`** – the default language of the instance: before sign-in, for everyone who does not choose
  another one in the account (More › Account › Language), for push notifications to them and for error messages
  to scripts without `Accept-Language`. The language of the browser plays no role. Dates are written as
  DD-MM-YYYY in both languages. Data stays as it was entered – names of items, categories and field labels; only
  the built-in category “Sonstiges” is shown as “Other” in English. The starter categories of a new database
  (Schrauben, Muttern …) are German and can be renamed.
- **Names** – optional. Left out, the app is “bruno workshop” with “bruno” under the icon in every language, and
  the headings follow the language (“Queue” / “Warteschlange”, “Inventory” / “Inventar”); set, they apply as they
  are in every language.
  `shortName` should have about 12 characters at most, otherwise the phone cuts it off. Title, name and
  description in the install dialog (manifest) and in `index.html` come from the default language.
- **`adminName`** – optional name of the admin. Set, the job form says “No problem – Alex picks a suitable
  material.” / „Kein Problem – Alex sucht ein passendes Material aus.“ instead of “the admin” / „der Admin“. The
  same in every language, at most 60 characters. Other texts still say “the admin”.
- **`loginTitle`, `loginTagline`, `loginFooter`** – optional texts of the sign-in page: the heading beside the
  logo (left out: the app name), the large line under it (left out: “Submit and track 3D and paper print jobs”
  in the language of the visitor) and a small extra line below it (left out: none). The same in every language,
  at most 160 characters each. Personal texts belong in `app.config.local.json` or `APP_CONFIG_JSON`, not into
  the repo.
- **`accentColor`** – the accent colour of buttons, selections, highlights and the app icon. Allowed are the
  colourful ones of the [Tailwind palette](https://tailwindcss.com/docs/colors): `red`, `orange`, `amber`,
  `yellow`, `lime`, `green`, `emerald`, `teal`, `cyan`, `sky`, `blue`, `indigo`, `violet`, `purple`, `fuchsia`,
  `pink`, `rose`; the default `teal` is OrcaSlicer's teal, the accent of the design (it gets Orca's exact tones;
  any other colour derives them from its palette). The UI fills controls with its shade 700 (white text on it) and
  draws progress, focus and selections in shade 600. The
  status colours (ready for pickup green, rejected red; printing takes the accent), the badge “Running low”
  (red), the warnings and the traffic light of the estimated stock stay the same whatever you choose. For the app icon (home screen, favicon) run `npm run pwa-assets` once afterwards and
  commit the new icons in `public/`. Phones that already installed the app keep the old icon unless the icon
  file names change: raise `ICON_REVISION` in `scripts/icon-files.ts` before generating (see the comment there).

**Own values that should not be in the repo** (personal names, for example) go into a file
`app.config.local.json` next to `app.config.ts`. It is listed in `.gitignore` and overrides only the fields it
names:

```json
{ "language": "de", "shortName": "My printer", "queueTitle": "Print shop", "inventoryTitle": "Storage" }
```

A release through GitHub Actions does not have that file; there the GitHub variable `APP_CONFIG_JSON` with the
same content takes its place (see [docs/DEPLOY.md](docs/DEPLOY.md#releases-automatically-by-tag)).

Changes apply from the next build or deploy; `npm run dev` restarts by itself when `app.config.ts` changes, after
a change to `app.config.local.json` restart it once. An unknown colour name, a typo in a field name, an unknown
language or an empty name stops the build with an explanation.

If the app runs under a domain of your own, put its address as `PUBLIC_BASE_URL` into `wrangler.jsonc`, so that
the QR labels point to it ([docs/DEPLOY.md](docs/DEPLOY.md#the-address-in-the-qr-labels)).

## Commands

| Command | |
| --- | --- |
| `npm run dev` | Vite + Worker locally (applies pending migrations first) |
| `npm run db:reset` | Reset the local database, files and photos (stop the dev server first) |
| `npm run typecheck` | TypeScript for shared code, client, worker and tests |
| `npm run test` | Unit tests (Node), component tests (happy-dom) and API tests (workerd with a local D1/R2) |
| `npm run format` / `format:check` | Apply or check Prettier |
| `npm run build` / `preview` | Production build; run it locally as in production (with the service worker) |
| `npm run deploy` | Build + `wrangler deploy` (otherwise by tag `v*`, see [Releases](docs/DEPLOY.md#releases-automatically-by-tag)) |
| `npm run pwa-assets` | Generate the app icons in the accent colour of `app.config.ts` |
| `npm run user:create -- --name "…" --admin [--remote]` | Create an admin or reset a PIN |

## Documentation

- [docs/DEPLOY.md](docs/DEPLOY.md) – first-time setup on Cloudflare, phone, releases by tag, updates, backups,
  troubleshooting
- [docs/API.md](docs/API.md) – the API with curl examples; complete as OpenAPI at `GET /api/openapi.json`
- [docs/AGENT.md](docs/AGENT.md) – instructions to hand to an AI agent together with an API token
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) – architecture, data model and conventions in detail
- [CLAUDE.md](CLAUDE.md) – rules for AI agents

## Structure

```
src/shared/   zod schemas (validation, types, OpenAPI), rules, material catalogue – for client and worker
src/worker/   Hono API: routes/ (HTTP) → services/ (logic + SQL) → D1/R2, plus the cron for clean-up and backups
src/client/   React app: pages/, components/, api/ (queries), lib/ (DOM-free logic)
migrations/   D1 migrations        db/   sample data        test/   unit and API tests
app.config.ts settings of your own instance (language, names, accent colour)
```

The code of the inventory lives in folders named `inventory/` inside each of these. The inventory was a separate
app until version 1.0.0; version 1.1.0 brought it in with its Git history, so `git log` and `git blame` reach back
to its beginnings.

## AI note

This project was built with the help of AI: large parts of the code, the tests and the documentation were
written with [Claude Code](https://claude.com/claude-code) (Anthropic), under the guidance and responsibility of
the maintainer. Automated tests and CI safeguard the behaviour, but mistakes are still possible. Check the code
yourself before you rely on it for anything important; the disclaimer of the [MIT licence](LICENSE) applies.

## Licence

[MIT](LICENSE) © 2026 Florian Frankreiter
