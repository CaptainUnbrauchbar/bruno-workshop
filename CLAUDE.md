# Print Queue with workshop inventory (PWA)

Mobile-first web app (UI in English and German): print jobs for a 3D printer and a paper printer, and for admins a
workshop inventory (parts, filament spools, locations, QR labels). One Cloudflare Worker serves API + SPA; data in D1,
files in R2. Submodule of `bruno` (`../`): its `CLAUDE.md` has the agent workflow (to-do list, worktrees in
`../.work/`).

> **Status (2026-12-18):** v1.8.0 is live on Cloudflare (the spools in the AMS slots in the printer view, plate
> warnings with “Ignore issue”, a camera plate scan, and confirming the plate with a job to start; before that the
> service worker repair, the tool category `Werkzeug` in the inventory, spool fields, the bridge's print queue, the
> design “Konsole” in the OrcaSlicer look and the live printer view); versions and changes: the GitHub releases. Push
> messages on real devices are still untested.

**Details live in `docs/ARCHITECTURE.md`** (architecture, folder structure, data model, API short reference, all
conventions, access for agents): read the section of the area you change and update it with the change. API:
`docs/API.md`, `docs/AGENT.md` (update both when the API changes); deployment: `docs/DEPLOY.md`.

## Rules

- **main is protected:** pull requests only (required checks `check (Node 24)`, `check (Node lts/*)`), no force push.
  Branch, push, pull request and merge only after asking. Only main is deployed, by a release tag.
- **Releases:** a pushed tag `v*` deploys (`.github/workflows/release.yml`; `package.json` version = tag; applies
  the D1 migrations). `npm version X.Y.Z --no-git-tag-version`, commit, `git tag -a vX.Y.Z -m "…"`; push only after
  asking; clear data-deleting migrations with the maintainer first.
- **Language:** English for code, docs, comments, tests, logs, commits; German only in the `de.ts` catalogs and in
  data. Talk to the maintainer in their language (usually German).
- **UI texts only through the catalogs** (`src/client/i18n/en.ts` then `de.ts`; Worker: `src/shared/i18n/api/`),
  German in "du". Never write the app's names into code (`appName()` and friends). Dates and numbers only through
  the format helpers.
- TypeScript strict, no `any`; zod schemas in `src/shared/` are the single source (the client imports types only).
  SQL only in `src/worker/services/`, always `.bind()`. Schema changes only as a new migration; never edit an
  applied one. Inventory quantities through `adjust`/`weigh`.
- Windows 11 dev machine: npm scripts cross-platform (Node scripts in `scripts/`, no Bash syntax in `package.json`).
  New packages with install scripts: check, then `npm install-scripts approve`. Do not install or run the `cf` CLI
  without asking (`WRANGLER_HIDE_BANNER=true` hides its banner).
- No secrets (`.dev.vars` is ignored), no personal names or real instance addresses in docs and examples.
- **Before finishing:** `npm run format:check`, `npm run typecheck`, `npm run test`; check UI changes in the browser.

## Commands

```
npm run dev          Vite + Worker locally at http://localhost:5174 (applies pending migrations first)
npm run db:migrate   Apply the migrations locally
npm run db:seed      Load the sample data (into an empty database only, otherwise IDs collide → db:reset)
npm run db:reset     Delete the local database, files and photos, migrate, seed (stop the dev server first:
                     Windows locks the file)
npm run user:create  Create a user/admin directly in D1 or reset a PIN (--name, --admin, --remote)
npm run typecheck    tsc -b for shared code, client, Worker, Node configuration and tests
npm run test         Vitest: unit tests (Node) + component tests (happy-dom) + API tests (workerd, local D1/R2)
npm run build        Production build into dist/ (including the service worker)
npm run preview      The build locally as in production (with the service worker, e.g. for push)
npm run deploy       Build + wrangler deploy; apply pending migrations first (first-time setup and updates:
                     docs/DEPLOY.md)
npm run pwa-assets   Generate the app icons in the accent colour of app.config.ts (colours public/icon.svg)
npm run cf-typegen   Generate worker-configuration.d.ts from wrangler.jsonc
npm run format       Prettier (Markdown is excluded); `npm run format:check` only checks (CI)
```

Local accounts (seed): Admin / 1234, Max / 1111 (may create API tokens), Lea / 2222 (reads the filament of the
inventory), Tom / 3333 (deactivated). The admin's PIN is from before admins needed 8 characters: signing in works,
a new one must be longer.
