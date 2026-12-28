# Architecture and conventions

The detailed reference of this repo, moved here from `CLAUDE.md` (2026-12-14) so that agents load it only when
they need it. Read the section of the area you change; keep it current in the same pull request.

## Architecture

- **One Worker, one origin.** Hono API under `/api/*`; the React SPA is served as Workers Static Assets
  (binding `ASSETS`, `not_found_handling: single-page-application`, `run_worker_first: ["/api/*", "/assets/*"]`).
  No CORS. (Cloudflare recommends Workers + Static Assets over Pages Functions; deploy with `wrangler deploy`.)
  The Worker runs first for `/assets/*` (public, no sign-in) and fetches the file from `ASSETS`; a file that does
  not exist there would get the SPA fallback (index.html with 200, also a 304 for it), which the service worker
  would keep as a script for good. That answer becomes a plain `404` with `Cache-Control: no-store`
  (`src/worker/lib/assets.ts`); every real asset passes unchanged. Every other path is served by the assets
  without the Worker.
- **Local development:** `@cloudflare/vite-plugin`. `npm run dev` starts Vite (HMR) and the Worker in workerd with
  a local D1 and local R2 (state in `.wrangler/state`). The only configuration is `wrangler.jsonc`. The plugin is
  pinned to `~1.72` (2.x only reads `cloudflare.config.ts`); therefore `compatibility_date` must not be newer
  than its workerd (currently `2026-12-01`).
- **Bindings and env types:** static assets `ASSETS`, D1 `DB` (database `printqueue`), R2 `FILES` (bucket `printqueue-files`: files of the
  jobs under `jobs/`, backups under `backups/`), R2 `IMAGES` (bucket `inventory-images`: photos of the inventory
  under `items/`; the bucket name comes from the former inventory app) and the variable `PUBLIC_BASE_URL` (base
  address in the QR labels, empty = the address of the app; locally through `.dev.vars`).
  `worker-configuration.d.ts` is generated with `npm run cf-typegen` (after every change to `wrangler.jsonc`, and
  only once `src/worker/index.ts` exists, otherwise `mainModule` is missing). No required secrets: users and PIN
  hashes are in D1, and the app generates its VAPID keys itself (`app_settings`). Optional secrets: the Cloudflare
  Realtime app of the camera for viewers (`REALTIME_SFU_APP_ID`, `REALTIME_SFU_APP_SECRET`, type `Secrets` in
  `src/worker/env.ts`); without them its endpoints answer 503. The Durable Object `BRIDGE_HUB` (class `BridgeHub`,
  SQLite storage, migration tag `v1-bridge-hub`) holds the camera's state ("Camera for viewers" below).
- **Layers in the Worker:** `routes/` (HTTP, validation with zod) → `services/` (logic + SQL) → D1/R2. Services
  import nothing from Hono, so that they stay usable outside HTTP (for an MCP server later, for example).
- **Shared code:** `src/shared/` (zod schemas; printers, statuses, permissions, file rules and retention in
  `jobs.ts`; material catalogue and cost estimate in `filaments.ts`; formatting; `inventory/` with the schemas,
  the category logic, the empty weights of spools, the filament calculation with the naming rule, the spool
  fields with the default filament IDs, and the price calculation). It must use neither DOM nor Workers APIs. Permissions (`canViewJob`, `canEditJob`,
  `canDeleteJob`, `canCommentJob`) are the same in client and Worker.
- **Frontend:** React + React Router (library mode) + TanStack Query + Tailwind 4 + lucide-react. Lists:
  `['jobs','mine']` (`GET /api/jobs`) and `['jobs','all']` (`GET /api/admin/jobs`, admins only), both refreshed
  every 30 s. A single job `['job', id]` starts with the state from a list. After every change both lists are
  loaded again (places shift). The filters of the admin list are in the URL. History `['events', id]` (30 s).
  The job form, “More” and the users are chunks of their own (`React.lazy`), and so is three.js (only when the 3D
  preview opens). Every page of the inventory is a lazy chunk, too (see “Inventory in the
  client”).
- **Pages for admins:** `client/lib/access.ts` is the one rule of the client, as `requireAdmin` is for the API:
  the shell (`AppShell`) asks `canOpen(user, pathname)` for every address and shows `AdminOnlyNotice` to everybody
  else instead of the page. Admin pages are `/admin…`, every path of the inventory section (`INVENTORY_PATHS` in
  `client/lib/inventory/routes.ts`) and `/more/data-transfer`. A page added to `INVENTORY_PATHS` is protected
  without further ado. The one exception: people with an inventory permission open the list and the item detail
  (`isInventoryReadPath`: `/inventory`, `/item/:id`), read-only. The Camera tab's page `/camera` (`CAMERA_PATH`)
  opens for admins and for `camera.always`; everybody else gets the notice with its camera text. The API checks
  anyway; this is about a clear message and about friends not loading the admin screens.
- **Permissions** (`src/shared/permissions.ts`, table `user_permissions`; the owner's model of 2026-12-21): beyond
  the role an admin grants single people, in the user sheet when creating or editing, grouped there under
  Requests, Camera, Slicing, Inventory and Other: `jobs.3d` / `jobs.paper` (request prints on that printer),
  `queue.position` (see on one's own waiting request how many are ahead), `camera.own` (the camera on one's own
  request while it prints and 10 minutes after), `camera.always` (the camera tab, any time; implies `camera.own`:
  the checks follow `IMPLIED_BY`, the sheet ticks and locks the implied box, the rows keep what the admin chose),
  `slicing.own` (slice one's own 3D requests, phase 3), `inventory.part` / `inventory.filament` /
  `inventory.tool` (read the items of that kind) and `api_tokens` (create API tokens; tokens never reach the
  camera). Operating the printer is no permission: admins only. Admins have every permission without a row. A new
  person gets `DEFAULT_PERMISSIONS` (`jobs.3d`, `jobs.paper`, `queue.position`, `camera.own`): ticked in the
  create form, and the API's default when `permissions` is left out; migration 0015 gave them to every existing
  friend. The session user (`SessionUser.permissions`, also in `GET /api/auth/me`) carries them; sessions and
  tokens read them on every request, so a change applies at once. Rules in shared code (`hasPermission`,
  `canRequest`, `requestablePrinters`, `canRequestAny`, `canSeeQueuePosition`, `canSeeOwnCamera`,
  `canSeeCameraAlways`, `canSliceOwn`, `readableItemTypes`, `canReadInventory`, `canEditInventory`,
  `canUseApiTokens`), the same in client and Worker. Requests: `createJob` and a change of printer in `updateJob`
  answer 403 without the printer's permission (`assertCanRequest`); the job form offers only the allowed printers
  (none: a notice, and no “New” tab or button). The place in the queue: `forViewer` sets `queue_position` to
  `null` on the own-job routes without `queue.position` (the client then shows the plain state, and the form no
  count of waiting requests). Worker:
  `requireInventoryRead` for `/api/inventory/*` (routes in `routes/inventory/read.ts`, filtered by kind through
  `listItems({ types })` and `listCategories(types)`; an item or photo of another kind is 404) and
  `requireTokenPermission` for `/api/tokens*`. Client: `useInventoryAccess()` (`canEdit`, `types`) hides the
  tabs of the section, “new item”, the quick actions, the photo sheet, the link to the location and the actions
  of the detail; the filter chips Parts/Filaments/Tools only show when more than one kind is readable (and only for the kinds granted). The list and the categories come
  from `/api/inventory/…` for admins as well, and so do the photos (`imageUrl`); everything that changes stays
  under `/api/admin/inventory/`.
- **Navigation:** friends have three entries (My jobs, New, More), four with an inventory permission (Inventory
  before More); “New” only with `jobs.3d` or `jobs.paper`. Admins have five, which is what still fits the tab bar of a phone: Queue, Mine, Inventory,
  Users, More. On the phone a dark tab bar, on the desktop a dark rail with the app's logo and the “New job”
  button (a column as tall as the page, its content sticky at the window's height with the user at its foot and a
  scroll of its own); the active entry has an accent mark, counts sit in an accent badge. The friends' “New” is the
  accent square of the tab bar, so My jobs shows its own new-job button only to admins. The inventory has one entry
  there; its own pages (Items, Locations, Scan, Categories, Labels) share one head (`InventoryHeader` in
  `SectionNav.tsx`): the title of the section, a line for the page that is reserved while it loads, the page's
  action and a fixed row of five equal tabs. It has the same size and place on every page; the accent line under
  the tabs slides from the page shown before to the new one (the index of the previous tab is kept in the module,
  as every page mounts its own head). The queue's printer switch is a pill that slides on its track. The import (“Import & restore”) is a row under More › Administration.
- **Settings of the instance:** `app.config.ts` (in the repo: `language: 'en'`, `accentColor`, the names only as a
  commented-out example), overridden by `app.config.local.json` (not in the repo, for personal values) and by the
  environment variable `APP_CONFIG_JSON` (a GitHub variable in the release workflow). Loaded by
  `scripts/load-app-config.ts`, checked in `scripts/app-config.ts` (without Node APIs, tested; a fixed list of
  keys, because the names are optional). Do not write personal names into the repo. The names (`appName`,
  `shortName`, `queueTitle`, `inventoryTitle`, and `adminName` for texts that name the admin, so far only
  `filament.undecidedHint`; plus `loginTitle`, `loginTagline`, `loginFooter` for the sign-in page, up to 160
  characters, through `loginTexts()`) are optional: left out, they follow the language
  (`DEFAULT_APP_NAMES` in `src/shared/i18n/appNames.ts`: the app is “bruno workshop”, “bruno” under the icon, the
  same in both languages; the headings are translated); set, they apply as they are. The title of the OpenAPI
  document is `<appName> API` in the default language. The Vite plugin
  `app-config` puts `<html lang>`, title, description and `<noscript>` into index.html (default language) and the
  accent shades as `--accent-50 … 950` in a `<style>`; `@theme inline` in index.css turns them into the Tailwind
  colour `accent`. Language and names reach client and Worker through `define` as `__APP_CONFIG__`
  (`InstanceConfig`; `src/shared/i18n/instance.ts`: `INSTANCE`, `DEFAULT_LANGUAGE`; `client/lib/appConfig.ts`:
  `appName()`, `queueTitle()`, `inventoryTitle()` in the active language, `adminName()`); the manifest uses the default
  language. `vitest.config.ts` defines `__APP_CONFIG__` for all test projects with `en`. `npm run pwa-assets`
  colours `public/icon.svg` first (`scripts/icons.ts`) and also uses the colour as the icon background. The PNG
  icons carry a revision in their names (`pwa-192x192-v3.png`, `scripts/icon-files.ts`), because installed apps
  renew their icon only when the icons in the manifest change: a new icon raises `ICON_REVISION`, and the two
  names in `public/push-sw.js` follow by hand. `vite.config.ts` stops when a named icon is missing in `public/`.
  The logo on the login page and in the sidebar is `public/icon.svg` itself (`AppLogo`).
- **Languages (i18n):** English and German, a module of our own without a library. Core:
  `src/shared/i18n/core.ts` (languages, `pickLanguage`, numbers, plural, dates as DD-MM-YYYY with 24 h in both
  languages, relative time), `src/client/i18n/store.ts`, `test/unit/i18n-core.test.ts`. Catalogs:
  `src/shared/i18n/api/{en,de}.ts` (statuses, printers, kinds of files, errors, keys of the zod messages, push,
  and the section `inventory`; for Worker and client) and `src/client/i18n/{en,de}.ts` (UI, one section per
  area such as `jobs`, `form`, `filament`, `materials`, `adminJob`, and for the inventory `item`, `stock`,
  `quantity`, `itemForm`, `categoryForm`, `labels`, `scan`, `transfer` …). `en.ts` is the source, `de.ts` has the
  same shape through `satisfies` (a missing key is a type error). Texts follow the section Texts of the design
  (`docs/DESIGN.md` in the umbrella repo): short, facts before sentences, no greetings, no ellipsis; a status is
  one short word (`led` sets it in lowercase). Components take `useT()`, code outside them
  `getT()`; the API texts are under `t.api` in the client. Each language is a chunk of its own; `main.tsx` loads
  the active one before the first render. Formatting in the active language goes through `client/lib/format.ts`
  (`formatBytes`, `formatEuro`, `formatSize` …); DOM-free logic gets `t` or `lang` as a parameter. Which language:
  the default of the instance (`language`), per account `users.language` (`PATCH /api/auth/me`, `null` =
  default), in the browser `localStorage.language`; the language of the browser is never detected. After sign-in
  and after `GET /api/auth/me` the client takes `language ?? default_language` (`applyLanguage` in
  `api/queries.ts`); `RouterProvider key={language}` rebuilds everything on a change; switching is under
  More › Account › Language (`LanguageSheet`). The client sends `Accept-Language`; the Worker answers in that
  language, otherwise in the default language (`lib/language.ts`). Services throw `AppError` with a function
  `(m) => m.errors.…`, and `toBody(m)` builds the text per request. zod schemas carry their own messages as keys
  (`msg('title_empty')`), translated in `zodToAppError`; zod's built-in messages come in the default language
  (`z.config` in the Worker). Push goes to every recipient in their language (payload with `lang`). Fixed choices
  are stored as codes and shown translated: `material` `undecided` (no idea) and `any` (doesn't matter), `color`
  `any` (`MATERIAL_UNDECIDED`, `MATERIAL_ANY`, `COLOR_ANY` in `shared/jobs.ts`, shown through
  `displayMaterial`/`displayColor` in `client/lib/jobs.ts`). Data is not translated, with two exceptions: the built-in categories “Sonstiges” and “Werkzeug” are shown as
  “Other” and “Tools” in English (`categoryName`/`categoryValue` in `client/lib/inventory/categoryName.ts`). The OpenAPI document (title, tags, summaries, descriptions, examples)
  is English and is not translated per request.
- **Auth:** sign-in with name + PIN (`POST /api/auth/login`). PIN hash PBKDF2-SHA256, 10,000 iterations
  (`src/worker/lib/pin.ts`, deliberately moderate because of the 10 ms CPU of the free plan). A session is a
  random token in the cookie `pq_session` (180 days, HttpOnly, Secure, SameSite=Lax, renewed as it is used); D1
  only holds its SHA-256. Signing out, deactivating and a change of role delete sessions; changing one's own PIN
  ends all sessions and gives the device a new one (`POST /api/auth/pin`, 204 + new cookie). Middleware
  `requireAuth` for `/api/*` except `/api/auth/login|logout|me`: first `Authorization: Bearer pq_…` (API token,
  without CSRF), otherwise the cookie with a CSRF check (Hono `csrf()`); `requireAdmin` for `/api/admin/*`,
  `requireSession` (no token) for `/api/tokens*`, `/api/auth/pin` and `PATCH /api/auth/me`. On a 401 the client
  goes to `/login?next=…`. A PIN instead of a password on purpose (simple for friends).
- **Admin secret:** admins reach the inventory and every job, so they need a PIN (or password) of at least 8
  characters (`ADMIN_PIN_MIN` in `shared/jobs.ts`), enforced wherever an admin's PIN is set: creating an admin,
  promoting a user (needs a new PIN in the same call, because only the hash of the old one is known), a new PIN
  for an admin, an admin's own PIN change, `user:create --admin`. Never at sign-in: admins with a shorter PIN from
  before still get in. Friends keep `PIN_MIN` (4). The forms say so and check it before sending
  (`client/lib/pinRules.ts`); the sign-in page can switch between the number and the letter keyboard.
- **Sign-in lock** (`services/loginAttempts.ts`): fixed windows in `login_attempts` – `name:` 5 in 15 min, `day:`
  20 per name in 24 h (PINs are short), `ip:` 10 in 15 min (IPv6 per /64, `loginRateKey`), `*` 30 over all in
  15 min. The attempt is reserved atomically before the PIN is checked (`reserveLoginAttempt`) and given back on
  success (`releaseLoginAttempt`). It applies to sign-in and to the PIN change (wrong current PIN → 400 with
  `details`, then 429). Unknown names count the same and cost the same computing time. A new PIN from the admin or
  from `user:create` lifts the lock of that name.
- **API tokens:** only admins and people with the permission `api_tokens` manage them (`/api/tokens*`, 403
  otherwise; “More” hides the section). Taking the permission away (or demoting an admin without it) deletes the
  person's tokens in the same batch, and `findApiTokenUser` refuses a token of a person without it all the same.
  Migration 0007 deleted the tokens of every non-admin (owner's decision, 2026-12-15). `pq_` + 43 characters
  base64url; `api_tokens` only holds the SHA-256 and a prefix. A token acts
  with the rights of its person – the token of an admin reaches `/api/admin/*` including the inventory – and
  only works for active accounts; `last_used_at` is updated once an hour at most. At most 10 per person. Jobs
  submitted with a token have lower priority (see “Queue”). A token has a **kind** (`api_tokens.kind`,
  `API_TOKEN_KINDS` in `shared/bridgeRules.ts`): `personal` as described, or `bridge`, the token of the printer
  bridge. Only an admin makes a bridge token (More › For scripts and AI agents, the choice “Printer bridge”;
  `POST /api/tokens { kind }`); it is deleted when that person stops being an admin and refused all the same
  (`findApiToken`). `requireAuth` refuses it on every call that `bridgeTokenAllows` (`lib/bridgeScope.ts`) does
  not list – before any route runs, so a new route is closed to it until listed – the middleware
  `bridgeInventoryScope` narrows the listed inventory calls to filament and its tag fields, and
  `GET /api/auth/me` does not know it (`findApiTokenUser` answers personal tokens only). See “Intake for the
  bridge”.
- **First admin:** `npm run user:create -- --name "…" --admin [--remote]` (`scripts/create-user.ts`, runs
  directly with Node through type stripping and uses `src/worker/lib/pin.ts`). If the name exists already, it
  sets PIN and role anew, activates the account, signs out its devices and lifts a sign-in lock (emergency
  access). The admin creates all other accounts in the app.
- **Queue:** every printer has its own. The order is `jobs.queue_pos` (REAL); the place (`queue_position`) is
  computed with `ROW_NUMBER() OVER (PARTITION BY printer ORDER BY queue_pos, id)` over the waiting jobs. Moving
  renumbers the queue. **Low-priority API jobs:** jobs submitted with an API token (`via_api`, set in
  `POST /api/jobs` through `authMethod === 'token'`) go to the end; jobs from the app line up behind the last
  waiting job from the app (those behind it move by `queue_pos + 1` in the same batch), and to the front when no
  job from the app is waiting (`queueSlot` in `services/jobs.ts`). The same holds for a change of printer and for
  going back to “waiting” (except from printing: to the front). Moving by hand is free.
- **Files:** `PUT /api/jobs/:id/files?kind=model|image|document&name=…` with a raw body and `Content-Length`.
  Models (≤ 50 MB) are streamed straight to R2; photos (≤ 1 MB) and PDFs (≤ 25 MB) are read and checked by their
  first bytes. The content type comes from the extension, not from the browser. The browser shrinks photos to at
  most 1600 px first (WebP, JPEG as a fallback). Served only through the Worker (`/api/files/:id/:name`), photos
  inline, everything else as a download, with `nosniff`. R2 key `jobs/{jobId}/{uuid}.{ext}`. The client uploads
  with XMLHttpRequest (progress). For STL/OBJ `client/lib/model.ts` computes volume and dimensions, for a 3MF the
  reader of the slicing pages in its worker (`measure` in `client/lib/project/`: the volume of all plates without
  cut-outs, and the size if there is one plate), which travel as query parameters (`volume_cm3`, `size_x|y|z`).
- **Retention and backups:** daily cron `30 3 * * *` (`scheduled` in `src/worker/index.ts` →
  `services/maintenance.ts`): the files of picked-up and rejected jobs are deleted from R2 after 90 days
  (`FILE_RETENTION_DAYS`) and `job_files.deleted_at` is set – job, history and file row stay in the archive.
  Admin: “delete files now” per job, a storage overview. On Sundays the same run writes a JSON backup to
  `FILES` under `backups/` (`druckwarteschlange-<time>.json`, the newest 5 stay). `GET /api/admin/export` and the
  backup hold users (without PINs), jobs, history, the inventory under `inventory` (`locations`, `categories`,
  `items`, `sequences`) and what the printer bridge reported under `bridge` (`events`, `jobs`, `bookings`: the
  rows of `bridge_events`, `bridge_jobs`, `bridge_bookings`; `services/bridge/records.ts`,
  `shared/bridgeRecords.ts`) – no files, no photos, no API tokens (so no `api_tokens.kind`: a bridge token is made
  anew), and not `bridge_progress`, which is live data: replaced every 30 s, stale after two minutes, and the end
  of a job is in its machine job. Two parts come back: the inventory through its import, and the bridge's records
  through `POST /api/admin/bridge-records/import` (`restoreBridgeRecords`): `INSERT OR IGNORE` by id in one batch –
  it adds what is missing, never replaces or deletes, deducts nothing (the stock is in the inventory of the same
  file), and links a row to a request only when the database has that very request (the same `id` and
  `created_at` as in the file's `jobs`; requests come back through no import, so in a database set up anew the
  ids belong to others): otherwise events and bookings come back without the link and machine jobs are left out.
  The page “Import & restore” calls it with the same file right after the inventory import of an export or
  backup of this app (`components/inventory/RecordsRestore.tsx`): the preview names the rows of `bridge` and, by
  the same rule as the worker against `GET /api/admin/jobs`, how many keep their request
  (`lib/bridgeRecordsPreview.ts`); after the inventory's result the answer's counts follow (added, already there,
  without request); a call that failed for the connection or the server offers a retry, a refusal of the Worker
  (4xx) names the problems and offers none, and while it runs the page takes no other file. Afterwards the jobs
  and the inventory (open bookings, a spool's usage) are read anew. A file without `bridge` or with empty lists skips the call; a
  damaged `bridge` is named in the preview and skipped. Old backups of the
  former inventory app lie untouched in the bucket `IMAGES` under `backups/`: the app does not list them, the
  import accepts them.
- **History:** `job_events` (messages and status changes, optionally with a reason); `job_reads` holds how far
  each person has read. `unread_count` counts entries with text from others.
- **Web push** (`lib/webpush.ts`, without a library): VAPID JWT (ES256) + RFC 8291 (aes128gcm) with WebCrypto,
  checked against a test vector. It notifies through `waitUntil`: new job → admins, status change → owner
  (not when the owner changed it; a status the printer bridge reported always reaches the owner, `notifyStatus`
  with `actor` `null`), message → the other side, and what the printer reports → admins (below). 404/410 from the
  push service deletes the subscription. The service worker part is `public/push-sw.js` (through
  `workbox.importScripts`). The dev mode has no service worker → push only with `npm run build && npm run preview`.
- **A switch per kind of push (AP-40):** `src/shared/pushEvents.ts` lists the kinds, their audience and default:
  for every person the status of their own requests – `request_printing`, `request_done`, `request_other` (back
  in the queue, picked up, rejected), on by default as before –, for admins what the printer reports –
  `print_finished`, `print_failed`, `print_paused`, `hms_error`, on by default (the owner's defaults in the work
  package; a failed print, like a finished one, needs a person at the printer). A row of
  `push_preferences` is a switch the person set (`GET/PATCH /api/push/preferences`, own ones only; an admin-only
  kind is a 400 for others); `withPushOn` narrows the recipients of every status push and notice push, so the
  switches apply on all devices. More › Notifications shows them below the device switch (`PushEventSettings`):
  the rows come from the role at once, a toggle waits for the stored value, and each answer is applied to its own
  switch only (`lib/pushSwitches.ts`: two quick taps do not flicker). New jobs and messages have no switch; the
  settings say so.
- **Pushes of the printer (`services/machinePush.ts`):** after each call of `POST /api/bridge/events` (one call in
  the route, `notifyBridgeEvents`, in `waitUntil`): the intake's status pushes, and one push per notice it
  recorded for the first time (a repeat is `duplicate`, a notice past `expires_at` is `expired`: neither pushes).
  A notice goes to the admins with its switch on, never to the owner of the request as such – the owner learns
  the end of a print from the status push. One happening, one push per person: for an admin who owns the request
  and has `print_finished` on, whichever of the twins (`MACHINE_TWIN`: `job_completed` and `print_finished` of the
  same machine job) reached the app first sends the push. A failed print is no pair on purpose (owner 2026-12-20):
  the contract sends a queue job's `print_failed` after its `job_failed`, so as a twin the notice – the push with
  the printer's text, its code and what to do – would never reach an admin who owns the request; such an admin
  gets both, the status push and the notice. The status push is held back only when the notice is in
  the same call or was recorded before (`twinNoticeCame`); a notice recorded after the status push went out leaves
  that person out (`ownerToldBefore`). A notice that never comes or comes expired holds nothing back, so the end of
  one's own print never goes unheard. “First” is the inbox's own order (`rowid`; `received_at` has whole seconds),
  and both tests are strict, so two calls at the same moment give one push as well. Request titles in a notice are
  shortened to 60 characters, as in the status push. A pause a person made (`cause: user`) sends none. Text in the recipient's language: what
  happened in the title, the request (by its title in the app) and the file and plate in the body, for an HMS
  error the bridge's text in that language and the code, for a pause the bridge's text of the error in that language
  (`message` of the notice: the text of `print_error`, else of the HMS error that explains the pause) on a line of
  its own with the code beside “The printer waits for you.”, and without a text for a pause by an error the printer's
  code alone (`Error 0300-400C.`), for a failed print the title by its `reason` and the same way the bridge's text
  with the code beside “Check the printer and the plate.” (without a text `Error 0300-8014.` before it);
  the link opens the printer view; tag `job-{request}`, else `print-{job}`, else `printer`, so a newer push about
  the same print replaces the older one; the push service keeps it no longer than until its `expires_at` (TTL).
- **Inventory (admin section):** locations (a tree), categories (fields of the form, unit, chips) and items
  (parts, filament spools and tools) with photos in the bucket `IMAGES`. The code is in folders named `inventory`:
  `src/shared/inventory/`, `src/worker/routes/inventory/`, `src/worker/services/inventory/`,
  `src/client/api/inventory/`, `src/client/components/inventory/`, `src/client/lib/inventory/`,
  `src/client/pages/inventory/`, `test/api/inventory/`, `test/unit/inventory/`, `test/unit/client/inventory/`.
  Jobs and inventory share the building blocks (dialogs, form fields, shell, toasts, theme, token settings).
  - **Access:** every route is under `/api/admin/inventory/…`, so the one rule
    `app.use('/api/admin/*', requireAdmin)` protects it. `test/api/inventory/access.test.ts` takes every inventory
    route from the OpenAPI document and expects 401 without sign-in and 403 for a non-admin (session and token).
    New inventory routes go into `routes/inventory/` with a path under that prefix and a tag that starts with
    `Inventory` (the test finds them by it). Scripts and agents use a `pq_` token of an admin.
  - **Counted or estimated:** `stock_level` `NULL` = counted, then `quantity` applies. Otherwise an estimate
    `'low'|'medium'|'high'` (UI: Low / Medium / High), for parts only (CHECK) – for small parts nobody counts;
    `quantity` has no meaning then, and `adjust` answers 400.
  - **“Running low”:** estimated `stock_level = 'low'`, counted `min_quantity IS NOT NULL AND
    quantity <= min_quantity`. SQL in `IS_LOW_SQL` (`services/inventory/common.ts`), TypeScript in `isLowStock`
    (`src/shared/inventory/stock.ts`) – the same rule in both.
  - **Filament weight:** `quantity` = net weight left in g = `max(0, bruttogewicht_g − leergewicht_g)`. Fill
    level = `quantity / nenngewicht_g`. As soon as `leergewicht_g` is known, `bruttogewicht_g = leergewicht_g +
    quantity` always holds (`syncFilament`). Computed only in `src/shared/inventory/filament.ts` (client +
    server). Unit always `g`, never estimated. In a PATCH a changed gross (or empty) weight decides the quantity;
    an explicit `quantity` only wins when the gross weight stays the same. A gross weight the PATCH leaves out keeps
    the stored one (`keptAttributeKeys`, like the spool fields), and the edit form sends it only when the person
    typed a new one (`formToPatch`): a form left open does not undo a booking (`adjust`) or a weighing made
    meanwhile. It compares with the item as the form opened it (`ItemForm` keeps it), never with the list read
    again while the form is open, which already holds the new value and would make the old one look typed; the
    same holds for an unchanged quantity and the spool fields. Chosen over an `updated_at` check, which would refuse the save of every form open during a print's
    booking and, at one-second resolution, miss writes in the same second.
  - **Writes at the same moment:** `adjust` changes the quantity and the gross weight in one statement (two at once
    both count; only an empty weight stored as text is aligned afterwards, `syncGrossWeight`, guarded). A PATCH
    and a weighing compute from what they read, so their write is conditional – `WHERE quantity = ? AND
    attributes = ?` (a weighing: the attributes only, it sets the quantity outright) – and on a miss they read
    again and apply themselves to the new state, once more; a second miss is a 409 (`itemChangedMeanwhile`). So a
    save at the moment of an `adjust`, a booking or a weighing no longer undoes it. The spool-field write patches
    its keys in one statement (`json_patch`) and the bridge's bookings deduct in SQL, so neither needs the guard.
  - **Filament name:** `Material [variant] Colour` from `material`, `zusatz`, `farbe_name` (`filamentName`), for
    example “PLA Basic Weiß”. “Matte” belongs to the material (“PLA Matte”), product lines such as Basic or
    Texture to `zusatz`. `POST` without `name` builds it; `PATCH` never renames. The form follows the rule until
    the name is changed by hand (`autoName`, button “Automatic”); when editing, only if the name matches the
    rule. Names that differ are deliberate exceptions.
  - **Categories:** items refer to their category by name (`items.category`, case-insensitive), not by ID. A
    category sets the fields of the form (`fields`: `key`, `label`, `kind` `text|number|range|select|color`, `unit` for
    numbers and ranges, `options` for select, `default`), the unit of new items, whether new items are estimated
    (`estimate`), and up to 4 keys for the chips on the card (`summary`). An item with an unknown category
    creates it without fields. “Filament”, “Sonstiges” and “Werkzeug” are built in: they cannot be renamed or deleted, and
    “Sonstiges” / “Werkzeug” stay the stored values in both languages. Filament categories always have `nenngewicht_g`,
    `leergewicht_g`, `bruttogewicht_g` (`FILAMENT_WEIGHT_KEYS`, in the code, not in the database, with labels in
    the active language) and must not list them in `fields`; the same holds for the spool fields below, which no
    category of any kind may list (`builtin_spool_field`). Tool categories are always counted (`estimate = 0`,
    like filament) and allow custom units (default `Stk`/`pcs`). Renaming a category renames it in all its items;
    deleting one moves its items to “Sonstiges” (filament to “Filament”, tools to “Werkzeug”). Removed fields delete no values (they
    then show up as free attributes).
  - **Filament type and OrcaSlicer preset** (to-do `inventory-orca-preset-name`, migration 0011): a filament
    category stands for a filament type (all spools of one third-party PLA, say) and carries `slicer_preset`, the
    name of the owner's OrcaSlicer filament preset for those spools, entered once in the category editor (free
    text, trimmed, one line, at most 120 characters, not checked against OrcaSlicer; filament categories only).
    Every filament item carries it as the derived `slicer_preset` (a subquery on its category in `ITEM_COLUMNS`),
    so the bridge reads it from what it already fetches – the item list, the item, the lookup by tag – and passes
    it on per AMS slot for the OrcaSlicer plug-in (AP-37). No per-spool override: a spool of another type belongs
    in another category. A new filament category starts with the fields of the built-in “Filament”
    (`withFilamentFields`), so its spools get a name and a default filament ID like the others.
  - **Ranges:** the kind `range` (`src/shared/inventory/range.ts`, pure) stores a range as the canonical text
    `"230–250"` (en dash) or `"240"`; the Worker checks and normalises it when an item is written (400 with
    `details` otherwise), the form has two number inputs, display goes through `displayRange`. The nozzle and bed
    temperature of filament (`temp_duese`, `temp_bett`) are ranges since migration 0006; the import converts
    files from before (`upgradeFieldDef`, `upgradeAttributes`).
  - **Attribute keys:** `attributes` is a flat JSON object with values `string | number | boolean`. Keys are
    German, snake_case, without umlauts, the unit as a suffix (`gewinde`, `laenge_mm`, `kraft_kg`, `farbe_hex`,
    `temp_duese`). The keys a category knows are in the table `categories`; free keys are allowed.
  - **Price:** `price` in euros, `NULL` = unknown. A part: per unit (`unit`). Filament: the whole spool, relative
    to `nenngewicht_g` (there are spools with 750 or 800 g). Price per kg and the value of the stock (counted
    `price × quantity`, filament `price × quantity / nenngewicht_g`, estimated none) only in
    `src/shared/inventory/price.ts`.
  - **Empty weights of spools:** `src/shared/inventory/spools.ts` has estimates per manufacturer, as suggestions
    in the form only; weighing an empty spool is more accurate.
  - **Spool fields** (AP-32, `src/shared/inventory/spoolFields.ts`): every filament has, fixed in the code like
    the weights (`FILAMENT_SPOOL_KEYS`, labels in the active language), `nfc_uid` (UID of the spool's NFC tag:
    upper-case hex without spaces, colons, dashes; 4, 7 or 10 bytes), `bambu_tray_uuid` (spool ID of an original
    Bambu spool as the AMS reports it: 32 hex digits, upper case, not all zeros) and `tray_info_idx` (Bambu
    filament ID such as `GFL99`; trimmed, case kept, 2–16 letters or digits). Stored in `attributes`; the Worker
    normalises them on create, update and import (an empty value removes the key, an invalid one is a 400 with
    `details`, parts cannot carry them). The bridge writes all three when it links a spool at its touch panel, so
    `PATCH` merges them (`mergeAttributesPatch`, schema `AttributesPatch`): one the request leaves out keeps its
    stored value, taken from the row in the `UPDATE` itself (`json_patch`, `keptSpoolFieldsSql`), and `null` or an
    empty text removes it; the other attributes are still replaced as a whole. The edit form sends a spool field
    only when the person changed it (`formToPatch`; the tag fields it never sends, see below), so a form opened
    before a link does not wipe the tag. For the
    bridge's link there is `PATCH /api/admin/inventory/items/:id/spool-fields` (`setSpoolFields`): one
    `json_patch` of only those keys, so the bridge need not send the other attributes back and cannot undo an
    edit, adjust or weigh. An optional `if_current` (the values the caller read, `null` = empty) goes into the same
    statement as `AND json_extract(attributes, ?) IS ?` per field (`conditionSql`): of two writers that read one
    state only one matches, the other gets 409 with the code `precondition_failed` and the stored values in
    `error.current` (`assertCondition`, checked once before the statement for a precise answer, and again after a
    miss). Without it the write is unconditional.
    `nfc_uid` and `bambu_tray_uuid` are unique across all items: the Worker
    answers 409 naming the holder (`services/inventory/spoolFields.ts`), and the partial unique indexes of
    migration 0008 (`json_extract(attributes, '$.nfc_uid')`, the same for `bambu_tray_uuid`) catch two writes at
    the same moment and serve the lookup `GET /api/admin/inventory/items/lookup`. `tray_info_idx` is stored only
    when a person or the bridge sets it; the derived field `filament_id` of every item is that value, otherwise the default of
    the material (`DEFAULT_FILAMENT_IDS`, the generic Bambu profile, the source is named in the code), so it
    follows a change of the material; further materials such as `PCTG` and variants such as `PETG HF` have theirs
    in `DEFAULT_EXTRA_FILAMENT_IDS`, and a fibre-filled one (`PETG-CF`) gets the generic profile of its variant
    (`DEFAULT_FIBRE_FILAMENT_IDS`). The app neither reads nor writes tags and does not react to scans; that is
    the bridge's touch panel. The UIDs never show on cards or labels; the detail shows them in their own section,
    monospace and copyable. Duplicating a filament leaves `nfc_uid` and `bambu_tray_uuid` out of the copy (each
    tag belongs to one spool); `tray_info_idx` stays.
    **Who changes a tag** (the owner's decision of 2026-12-19): spools are created only in this app's inventory;
    an unknown tag is linked at the touch panel to a spool that has none yet. In the app a tag is only removed:
    the spool's page (admins) has "Remove NFC tag" and, for a Bambu spool, "Remove Bambu ID", each behind a
    confirmation; it sends `PATCH …/spool-fields` with `null` and `if_current` holding the value shown
    (`useRemoveSpoolId`), so a tag linked anew at the panel meanwhile gives `precondition_failed` (a toast says
    so, the list is read again) and stays; after a removal the bridge is told (`tellBridgeSpoolsChanged`). To move
    a tag, remove it here and link it at the panel. The edit form shows `nfc_uid` and `bambu_tray_uuid`
    read-only and never sends them, and refuses both as free attributes of a filament (`formToAttributes`);
    `tray_info_idx` stays editable. The printer view's slot sheet still links a Bambu spool through the bridge.
  - **Photos:** the browser shrinks them to at most 800 px width as WebP (< 100 KB, JPEG as a fallback), then
    `PUT /api/admin/inventory/items/:id/image` stores them in `IMAGES` (`items/{id}/{uuid}.webp|jpg`, at most
    300 KB). Served only through the Worker; deleting an item deletes its photo.
  - **Messages:** the section `inventory` of the API catalogs (`m.inventory.itemNotFound(id)`), own zod messages
    under `inventory.validation`. In an issue they carry the prefix `inventory.` (`msg()` in
    `src/shared/inventory/schemas.ts`, resolved in `lib/openapi.ts`), because `name_too_long` exists in both.
  - **Database:** migration `0005_inventory.sql` creates the three tables in their final form. The reference is
    in `test/fixtures/inventory-migrations/` (the nine migrations of the former inventory app);
    `test/api/inventory/schema.test.ts` proves that both give the same tables and starter categories.
  - **Import / restore** (`services/inventory/import.ts`, `POST /api/admin/inventory/import`): takes the part
    `inventory` of this app's export or backup, or the export format of the former inventory app (≤ 1.0.0: three
    lists at the top level). It replaces the three tables in one D1 batch and merges nothing; it keeps IDs and
    timestamps; 409 unless `?replace=true` when there is data (untouched starter categories are no data); parents
    before children; categories by name, with “Filament”, “Sonstiges” and “Werkzeug” guaranteed; derived fields are ignored;
    spool fields are normalised as on create, and an NFC UID or Bambu spool ID twice in the file is a 409.
    `weighed_at` (the last weighing of a spool, migration 0013) is an optional field of an item in the file:
    an ISO-8601 instant with a zone (`Z` or an offset) or `null`, anything else is a 400 (`items.N.weighed_at`).
    The change is additive and the file has no format version, so none changes: a file from before the field
    (an older export or backup, the former inventory app's) imports as it is and leaves `weighed_at` `NULL` –
    the import replaces the tables as a whole, so there is no current value to keep.
    Afterwards the AUTOINCREMENT counter of each table is at least 1000 above the highest imported ID
    (`sequences` in the file wins if higher, a counter is never lowered) – raised by inserting and deleting a
    placeholder row. Photos are not touched; `image_key` must have the form the app itself hands out
    (`items/{id}/{uuid}.webp|jpg`), because deleting an item deletes that object. In the app: More › Administration ›
    Import & restore (`DataTransferPage` under `/more/data-transfer`), with the row counts from
    `GET /api/admin/inventory/status`; an export or backup of this app restores the printer's records right after (the bridge's records, above).
- **Filament in the job form:** the spools are the filament items of the inventory with something left
  (`services/inventory/spools.ts`), sorted by material and colour. `GET /api/filaments` is the
  narrow endpoint friends may call: per spool ID, name, material, colour, manufacturer, rest in g, price per kg
  and `image_url` – nothing else of the inventory. **A person never deducts a print by hand:** the
  bridge's bookings deduct what a print used from its spool and set `filament_deducted` (“Intake for the bridge”);
  to correct a spool a person weighs it (inventory, and the touch panel). Marking a 3D job as done or “Record
  usage” in the management sheet only records spool, grams and cost (`PATCH /api/admin/jobs/:id` `filament`); it
  never changes the stock. The sheet has no deduction checkbox; for a job the bridge booked it shows the booked
  grams read-only, and the Worker keeps the booked usage (it ignores `filament` for such a job, the status and
  message still apply; the write itself is guarded by `filament_deducted = 0`, so a booking that lands between
  the route's check and the write is not overwritten either). `filament.deduct` is deprecated: an old client (an installed old PWA, an agent) may still
  send it, it is ignored with a log line and the call does not fail. A print the bridge never booked (printed
  elsewhere) is corrected with the inventory's own weighing or `adjust`.
  Price per kg from the price of the spool and `nenngewicht_g`, otherwise the typical price from `filaments.ts`.
  Without any filament item the overview says `connected: false` and the form offers its basic materials.
  Job form: the files directly below the quantity, the filament choice below them. What it costs stands
  right above the submit button (`CostComparison`, design “Konsole”): the same request in every material of
  the choice that has a price, with a bar and the middle of the estimate from the models (without a model the
  price of 10 g); a tap on a row chooses that material (the filament choice remounts through a `key`, so it
  leaves “Other” or the spool list). Next to the submit button `CostSummary`: the estimate of the chosen
  material (with a chosen spool from its price) and how many wait in that queue. `FilamentSelector`: material chips “No idea” (stores the code `undecided`: the admin chooses), then
  one chip per material value in stock (`stockMaterials`: “PETG” and “PETG Matte” separately, in the order of
  the catalogue, the base material before its variants, then unknown ones; density and fallback price from the
  base material through `findMaterial`; name, description, pros and cons from the catalog `materials[key]`, with
  the pros of the variant in front through `variantPros` → `filament.variant`, for example “Matte colour, no
  shine”; label through `materialLabel`), without filament in the inventory only the basic choice (`basic`);
  “Doesn't matter” (code `any`), “Other” and last “Choose an existing filament spool”. Only that chip shows the
  list of all spools; a chosen spool sets material, colour and colour value, hides the colour field and shows
  its photo. Colour chips = the colours in stock of exactly the chosen material (`stockColors`, with a colour
  dot) + “doesn't matter” (code `any`); without filament in the inventory the suggestions from
  `filament.colorSuggestions`. Material names come unchanged from the inventory (only whitespace is cleaned up)
  and are compared through `materialKey`. A material of an existing job that is no longer in stock appears as
  “Other”. The estimate uses the density of the catalogue, otherwise `DEFAULT_DENSITY`; grams need no price.
  Material catalogue (`MATERIALS`: only key, density and price; the texts are in the UI catalog): the basic
  choice PLA, PETG, TPU, ASA, ABS, PC, PA plus materials of their own (PLA-CF, PETG-CF, PCTG, ASA-CF, PC-ABS,
  PA-CF with aliases such as PAHT-CF, PPA-CF). `findMaterial` compares through `materialKey` (“PC ABS” =
  “PC-ABS”): the exact name or alias, or a variant, that is the catalogue name at the start and no letter after
  it (“PETG Matte” → PETG, but “PCTG” ≠ PC). Add new materials of their own to the catalogue, otherwise they end
  up as a variant of the base material their name starts with.
  Spool photos: friends cannot call `/api/admin/inventory/images/…`, so `GET /api/filaments/:id/image/:name`
  serves the photo (only for spools of the list; `name` = the file name of the key, which changes with every
  photo → `immutable`). The key stays in the Worker (`InventorySpool.image_key`), outwards only `image_url`.
  In the client everything that changes a spool also refreshes the filament picker (`queryKeys.filaments`).
  **The bridge hears of a changed spool** (to-do `spool-copy-stale-weight`): the bridge keeps a copy of the spools
  and refreshes it every few minutes, so after a weighing, an adjustment, an edit, a create or a delete of a
  filament item, a booking assigned with a deduction, or an import, the admin's
  browser calls `POST /api/app-access/refresh` of the bridge set up on this device (`tellBridgeSpoolsChanged`,
  `client/lib/bridgeSpoolHint.ts`; a second change within 1.5 s is the same call; then the slots and the bridge's
  spool picker are fetched again). The bridge reads the app's spools at once and sends its slots list again, so the
  touch panel shows the new weight within a second. A hint, never awaited and silent on every failure: without a
  bridge on this device (another device, a script, a phone away from the bridge) the bridge's periodic refresh
  brings the change, as before (an older bridge joins a refresh under way instead of following it, so the change
  may wait for the next one too). The Worker never calls the bridge.
- **Inventory in the client:** the cached full list (`['inventory','items']`) is the single source for items:
  search, filters, a single item, the number of items per category and the location detail are derived from it
  (at once, and offline). The categories themselves (fields, unit, chips) are a query of their own
  (`['inventory','categories']`); form and display logic get them as a `CategoryIndex` (`useCategoryIndex`).
  Every key starts with `inventory` (`queryKeys.inventory`), so none collides with the keys of the jobs.
  Quantity mutations carry the `mutationKey` `['inventory','quantity']` and compute optimistically with
  `src/shared/inventory/filament.ts` and `stock.ts` (`withQuantity`): the new number shows at once, is rolled
  back on an error, and with quick repeated taps only the last answer is taken over. Several quick changes to
  one item are summed up in one toast with “Undo” (`useQuantityActions`). The search field has local state and
  moves the URL along, because router navigations run as transitions; the navigation entry leads back to the
  search and filters used last (`inventoryListUrl`). The list lives at `/inventory`; all other pages have
  top-level paths (`/item/:id`, `/location/:id`, `/scan`, `/print-labels`, `/categories…`) that must stay,
  because printed QR labels contain them. On a desktop the item detail stands next to the list (child route).
  An item card names only the lowest location with the first line of its note in brackets (“Box 4 (A1)”: the
  note holds the compartment's coordinate; a long note is cut first); the detail shows the full path and the
  whole note below it (`itemPlace` in `lib/inventory/locations.ts`). The note comes from the list of locations,
  which only admins get: people who may only read see the last part of the path without a note; search and
  filters keep working on the full path.
  Chunks (`pages/inventory/lazy.ts`): the everyday pages as one (`core.ts`: list with detail, item form,
  locations), and the scanner (zxing), the labels (qrcode), the category management and the import each on
  their own.
- **QR labels and scanner:** the QR content is `${PUBLIC_BASE_URL || origin}/item/:id` or `/location/:id`
  (`labelUrl`; the base comes as `public_base_url` from `GET /api/admin/inventory/status`). The scanner (`/scan`,
  the native BarcodeDetector or zxing-wasm from the own origin) evaluates only the path (`parseScanText`), so
  labels with an old address keep working. Labels under `/print-labels` (the format last chosen is kept in `localStorage` as `labelFormat`, because the links to the page carry
  none; A4 sheet 3 × 8 with 70 × 37 mm
  (Avery Zweckform 3474) or 70 × 36 mm (3475, 3490: 4 mm above, 5 mm below), A4 sheet 7 × 27 with 25.4 × 10 mm
  (Avery Zweckform L4731REV: column pitch 27.9 mm, `pitchX`/`pitchY` in `LabelFormat`; the first label 13.2 mm from
  the top and 8.65 mm from the left, the owner's measurement of 2026-12-19; content inset 1.5 mm on the left,
  0.8 mm elsewhere; the number and one line of name; the first free label by row and column), 62 × 29 mm,
  30 × 15 mm) with `@page` CSS and `window.print()`; a warning when the base is an address a phone cannot reach.
  Every A4 sheet can be calibrated on the device (“Bogen ausmessen”: top and left margin of the first label,
  column and row pitch, inner margin and inner margin left; `LabelCalibration`, `calibrate` in `labels.ts`;
  `localStorage` `labelCalibration:<format id>`, defaults = the format's values, 0.05 mm steps, a warning when the
  last column or row runs off the sheet); the printer margin then scales the content as before. Formats with `shortCode` (today
  only the 25.4 × 10 mm sheet) carry a short code instead of the link: `BW:I<id>` for an item, `BW:L<id>` for a
  location (`shortCode` in `lib/inventory/scan.ts`, understood by `parseScanText`; alphanumeric mode, QR version 1
  with 21 × 21 modules at error correction M up to 16-digit ids, 7.2 mm on the label). Only the app's scanner opens
  it, a phone's camera app does not (the owner's decision of 2026-12-18). What a label says comes from `lib/inventory/labelContent.ts`: the code (`T042`, `F007`, `O013`, no “#” on any
  format) under or next to the QR code;
  filament with a colour dot (`farbe_hex`, printed with `print-color-adjust: exact`), only what the name does not
  already say plus the manufacturer, and rows for nozzle, bed and spool (diameter, nominal weight); parts with
  the chips of the card minus what the name says; locations with the parent path above the name. The content of every label is laid
  out in its cell minus the padding and scaled as a whole (`placeContent`): one scale for all labels of a sheet,
  the smallest any cell needs, so that nothing lands in the strip at the page edge that ordinary printers leave
  blank. The distance is the setting “Printer margin” in the print window (default 5.5 mm, kept in
  `localStorage` as `labelEdgeOffset`); the switch “Keep centred in the label” (default on, `labelCenterInCell`)
  keeps every box in the middle of its label and scales more, off shifts the edge labels inward and scales less; the 70 × 36 mm sheet also knows that the outer 1 mm of its left and right
  column carries no label (`sideTrim`). The title shrinks until its longest word fits (`fitFontSize`), because browsers on Windows
  do not hyphenate German.
- **Bridge (admins only):** the printer is reached through the bridge (`bruno-bridge` on the home server; umbrella
  repo, `docs/DECISIONS.md` E3). The admin's **browser calls it directly**; the Worker never proxies it and knows
  neither its address nor its token. Nothing in the app assumes Tailscale: the address is a setting. Under
  More › Printer (`BridgeSettings`) an admin enters the address and the admin token of the bridge
  (`ADMIN_TOKEN` in its `.env`) and tests the connection. `client/lib/bridge.ts` (DOM-free) checks the address
  (`https:`, or `http:` for `localhost`/`127.0.0.1`/`[::1]` only; no user info, query or fragment; never the app's
  own origin, so the token cannot reach the Worker) and the token (no spaces, at least 32 characters like the
  bridge), and keeps both on the device. **Storage: `localStorage`** (key `bridge`, `{ user_id, url, token }`),
  not IndexedDB: both are readable by any script of this origin, so IndexedDB would add no protection, only
  asynchronous code; the service worker does not need the token (it never calls the bridge). The entry belongs to
  the admin who saved it (another account on the device gets nothing), is removed by the button and by every
  sign-out (`useLogout`), never goes into a query key, a log or an error, and is never sent to `/api/*` of the
  Worker. `client/api/bridge.ts` is the typed client: `bridgeRequest` sends `Authorization: Bearer`, the active
  language as `Accept-Language` (the bridge answers its errors in English or German), `credentials: 'omit'`,
  `cache: 'no-store'`, no referrer and a time limit (8 s), and turns every failure into a `BridgeError` with a
  `kind`: `network` (no answer: offline, not in the VPN, CORS because the app's origin is not in the bridge's
  `APP_ORIGINS`, an invalid certificate – the browser does not tell them apart), `timeout`, `unauthorized` (401),
  `forbidden` (403), `http` (another error of the bridge, its message kept) or `invalid_response` (something else
  answered), `unsupported_version` (a contract of a newer version than the app reads). The queries that read the
  bridge (health, printer, queue, slots, spools, plug, camera, slicing) try a `network` error again twice after
  400 ms (`retryBridgeRead`): Firefox drops a call now and then right after quick reloads of the page, and the
  view showed "unreachable" until its next poll; a time-out or an answer of the bridge is not retried.
  **The browser's permission for the local network:** Chrome asks the user before a public page may call an address in
  the local network, and the bridge's tailnet address counts as one. Until it is allowed a call fails like one to a
  bridge that is away (`Failed to fetch`; nothing reaches the bridge) or waits for the prompt until the time-out, and
  after a few dismissed prompts Chrome blocks it by itself. So a call that failed without an answer reads the
  permission's state (`localNetworkBlock` in `client/lib/localNetwork.ts`: `local-network`, before that
  `local-network-access`; `loopback-network` for a bridge on this computer; a browser without them says nothing), and
  the `BridgeError` carries it (`localNetwork`: `prompt`, `denied` or null; the `kind` stays). The status light and the
  navigation then say “Not allowed” (`blocked`), the printer view and the connection test what to do. Chrome asks only
  once it finds the bridge, so with the VPN off the state is `prompt` as well: its hints name the VPN, too. A blocked
  call is not retried at once. `fetch` needs no `targetAddressSpace`: that is for `http://` addresses, and it changes
  nothing about the permission (tried in Chrome 159). `describeBridgeError`
  makes the bilingual texts with hints (VPN, `APP_ORIGINS` with the app's origin, certificate, token, updating
  the app). The shapes the client reads are zod schemas in `src/shared/bridge.ts` (error body,
  `GET /api/health`, the printer snapshot, the machine queue / plate contracts, the results of the printer
  actions `POST /api/printer/ignore` and `POST /api/plate/detect`, the slots and the spool copy); the client checks
  answers with hand-written guards (zod stays out of
  the bundle) that a unit test compares with those schemas. The connection test in the settings uses
  `GET /api/health`, cheap and token-checked, but it accepts every kind of bridge token (admin, panel, slicer), so
  it cannot tell a wrong kind apart; the printer snapshot can (the slicer's token gets 403).
- **Printer view (admins, AP-14):** `/admin/printer` (`pages/PrinterPage.tsx`, a lazy chunk;
  `components/printer/`) shows the bridge's **printer snapshot** (`GET /api/printer`, tokens admin and panel):
  connection and state, the job (progress, layers, time left, an estimated finish from `generated_at` plus the
  remaining minutes), nozzle / bed / chamber, the AMS slots as spools in their colour (slot names A1 … as on the
  printer, the colour also as text, remaining amount, the active slot), the external spool, the plate
  (clear / occupied / unknown, since when, type), firmware, USB stick and door when known, and the camera. Layout
  (variant C of the overhaul, owner 2026-12-19), the same order on both layouts: the camera (the full width on top on
  the phone; without a camera a compact box of one height in its place – from the first paint when the cached camera
  answer, else the last one this device kept for this bridge (`usePrinterCameraExpected`;
  `client/lib/bridgeMemory.ts` in localStorage), says there is none) and the job card with all controls in one
  column (job, temperatures, controls), side by side in one row of one height from 1280 px (4 : 3); then the AMS
  across the width (`components/printer/AmsCard.tsx`, four slots in a row from 1280 px); then the plate and printer
  details (two columns of facts from 1536 px) beside the smart plug (its switch at the card's foot with the warnings
  right under it). The tabs "Status" and "Print queue" are a large segmented control (48 px, the whole width on the
  phone). Slot values that are not the printer's now get a short marker in the AMS card's head (`Stand 19:05`,
  `staleSlotsMarker`; the full line is its title and stands in the slot sheet), so nothing moves when it comes or
  goes; spools that are the bridge's copy because it cannot reach the app (`spools_stale` of the slot list and the
  live `slots` message, as of `spools_synced_at`) get their own marker in the same place (`spools as of 09:05`,
  `staleSpoolsMarker`), only while a slot shows a spool and never beside the marker of a stale slot list, which
  wins; the job card's state line stays one line whatever the stage (`JobStateLine.tsx`; both tested in
  `printer-view-layout.test.ts`). **Camera (AP-15, `camera-in-app-printer-view`):**
  `components/printer/PrinterCamera.tsx` plays the printer's camera through the bridge's camera relay: 1080p as the
  camera sends it in the desktop layout, in the phone layout (below Tailwind's `lg`, 1024 px, where the tab bar
  replaces the rail; `CAMERA_DESKTOP_MEDIA`) the 720p stream that the home server re-encodes on its graphics while
  someone watches (`&quality=720p` on the relay's URL; 1080p, the bridge's default, stays out of the URL, and a bridge
  from before the quality ignores the parameter); the plate confirmation's sheet follows the same rule. A layout
  that changes while it plays (a tablet rotated, a window resized across the breakpoint) reconnects with the other
  quality once it stayed for 1.5 s (`CAMERA_QUALITY_SETTLE_MS`, `useCameraQuality.ts`). The player is
  go2rtc's own `video-rtc.js`, the same unchanged file of go2rtc 1.10.0 as the bridge's device page (MIT; go2rtc has
  no npm package of its own – the npm `video-rtc` is someone else's), in `src/client/vendor/go2rtc/` with its
  licence in `NOTICE`, types in `video-rtc.d.ts`, out of Prettier; the build keeps legal comments
  (`build.rolldownOptions.output.comments.legal` in `vite.config.ts`, which Vite 8 drops by default), so the MIT
  notice in `cameraPlayer.ts` stands in the emitted `cameraPlayer-*.js`; `components/printer/cameraPlayer.ts` subclasses it
  (`mode = 'webrtc,mse'`, video only, no ICE servers, never connecting or disconnecting by itself) and is loaded
  only when the bridge has a camera. The logic is `client/lib/printerCamera.ts` (DOM-free, calls, player and timers
  injected, tested in `printer-camera.test.ts`): `GET /api/camera` (`{ available }`; 404 from a bridge before the
  camera counts as none), then for every connection a new single-use ticket (`POST /api/camera/live/ticket`) and
  `wss://<bridge>/api/camera/live?ticket=…[&quality=720p]` – the token only ever in the `Authorization` header.
  States on the frame's chip: `checking`/`connecting`, `live`, and without a picture a line, a hint and “Try now”: `away` (close
  1014, or no picture within 20 s), `busy` (1013), `unreachable` (the bridge does not answer), `failed` (anything
  else); `refused` (401 or 403: the bridge refuses the camera for this sign-in) waits for “Try now”; final until the
  view opens again: `off` (no camera), `unsupported` (neither WebRTC nor MSE). A handshake the bridge refuses closes
  with 1006 before it opened whatever the reason (503 full, 401/403), so the controller then asks `GET /api/camera`
  with the token: refused there → `refused`, otherwise `busy`. Pauses grow from 5 s (away), 15 s (full), 2 s (bridge)
  or 1 s (broken) by doubling to 60 s (30 s for broken), reset by a picture; 2 s after a close 1001 (the bridge
  restarts); “Try now” starts no try sooner than 3 s after the last. It runs only while the view or sheet is open and
  the page visible, and closes WebSocket and WebRTC at once when the view closes, the page is hidden or the printer
  snapshot's query fails to reach the bridge (read from the query cache, no second poll; it opens again when the
  snapshot comes through). For the badge "who watches" on the touch panel at the printer the app tells the bridge the
  signed-in person (`user:<id>` and the name) with every ticket, reports `POST /api/camera/viewing` every 15 s while
  the picture plays and `POST /api/camera/viewing/end` when it stops (`client/lib/cameraViewing.ts`, tested in
  `camera-viewing.test.ts`; a bridge from before this answers 404 once and is left alone). The frame (docs/DESIGN.md of the main repository, “Camera frame”): 16:9 on `#141416` in
  both modes, the state at the top left on an opaque dark chip – `[live]` in light red `#FF7B72` with the cursor,
  the brackets and other states in the chip's light tones (index.css, `.camera-*`) – and full screen at the bottom
  right (`components/printer/useCameraFullscreen.ts`): the Fullscreen API on the frame where the browser has it
  (Android, desktop); without it (the iPhone, `document.fullscreenEnabled` false) the frame's own full screen – fixed
  over the page and the tab bar on the frame's dark ground, the page behind not scrolling, chip and button clear of
  the safe-area insets, closed by its button, Escape or back (one history entry of its own, beside the router's
  state, taken back when the frame goes away). Not `webkitEnterFullscreen` on the video: iOS's own player brings its
  controls for a live stream and no zoom of ours, and is unsure with Managed Media Source. **Zoom only in full screen**
  (`camera-pinch-zoom`, the owner's decision of 2026-12-21; `components/printer/useCameraZoom.ts`, the maths
  DOM-free in `client/lib/cameraZoom.ts`, tested in `camera-zoom.test.ts`): two fingers pinch (1× to 5×, about the
  point between them), one finger or the mouse drags when zoomed, a double tap or double click toggles 1× and 2.5× at
  that point, the wheel zooms at the pointer, `+`/`−`/`0` from the keyboard; the picture is clamped on its own
  letterboxed rectangle (no empty gap at an edge it can fill, centred along an axis where it is still smaller than
  the screen). Own pointer events rather than a library (`@panzoom/panzoom` clamps on the element, not on the
  `object-fit: contain` picture, and has no double tap). The transform goes to the player's host, which the frame
  owns, so a reconnect's new `<video>` keeps it; chip and buttons stay unscaled. A double tap or a key glides
  (200 ms) unless reduced motion is asked for. Outside full screen nothing listens: no `touch-none`, the page
  scrolls over the frame as before; leaving full screen drops the zoom. The plate
  confirmation sheet shows the same camera above its check (decided 2026-12-15), decided when the sheet opens from
  `GET /api/camera` asked beforehand (`usePrinterCameraAvailable`,
  kept 5 min): with a camera the frame is there from the start and keeps its height in every state, without one (or
  not known yet) there is none, so the check box never moves under the finger. The app sends no Content-Security-Policy (neither the Worker nor a meta
  tag); one for the whole app is still to come and would need, for the camera, the bridge's origin in
  `connect-src` (its `https:` and `wss:` address) and `media-src blob:` for MSE; WebRTC needs no directive.
  **The frame is shared:** `components/printer/CameraFrame.tsx` holds the chip, the spinner, the line with its
  button, full screen and the zoom in full screen; `PrinterCamera.tsx` puts go2rtc's player into its picture layer,
  the friends' camera (“Camera for friends” below) a `<video>` of the Realtime player.
  **Contract:** `PrinterSnapshotSchema` in `src/shared/bridge.ts` mirrors `PrinterSnapshot` of
  the bridge (`bruno-bridge`, `src/shared/printer.ts`) by hand; its fixed values (states, sources, plate
  states, colour pattern, `PRINTER_SNAPSHOT_VERSION`, the plate warning codes) are in the zod-free
  `src/shared/printer.ts`, which the client's guard imports. Fields the bridge added after `schema_version` 1
  (`print_error`, `print_error_message`, `detected_plate_id`, `detected_plate_type`, `speed_level`,
  `chamber_light`, `stage.phase`, `ams[].drying`, `ams[].trays[].reading`) are optional and
  nullable: an older bridge leaves them out. Every unknown value is `null` and shows as “unknown”, never as 0 (`client/lib/printer.ts`,
  DOM-free, makes the texts); unknown fields are ignored; a snapshot with another `schema_version` is not read at
  all (`parsePrinterSnapshot` → `unsupported_version`, the page says the bridge speaks a newer version and offers
  a reload). **What the printer is doing, fans, firmware** (bridge `stage`, `fans`, `firmware.check`, optional
  like the fields above): while the printer works on a print the job card's state is its phase (`stage.phase`,
  `phaseView`; the owner's variant C of 2026-12-19, as the touch panel): `[preparing]`, `[printing]`, `[changing
  filament]`, `[almost done]` (the air purification after the last layer, while the state still says printing),
  `[paused]` (whatever stage it keeps), with the stage beside it outside the brackets (`stageText`): this app's own
  words for the 14 names of `PRINTER_STAGES` (“Levelling the bed”, “Purifying the chamber air” …, the house way:
  every UI text from the catalogs), “Unknown stage (n)” for `unknown`, and the bridge's `label` (asked in the app's
  language) only for a name a newer bridge added; `none` and `printing` add nothing. While it prepares or finishes
  the printer's figures mean nothing (it still says 64 % while it purifies the air): the percentage and the time
  left give way (“Layers done” in place of the percentage while it finishes), the bar stands full and still with a
  hatching (`layer-bar-activity`), and the navigation shows the phase without a percentage. A snapshot without
  `phase`, an `idle` or `unknown` phase or one a newer bridge added falls back on the state. **AMS** (AP-46, read
  only): a drying unit (`drying.active`, `dryingView`) gets the mark border of a running card, `[drying]` beside
  its title and the run under the head (`PETG 65 °C · 11 h 25 min left`) instead of the unit's temperature; the
  reason codes are never shown. A slot whose spool the AMS reads (`reading: true`) says `[reading]` and “AMS reads the
  spool” instead of the filament it reported before (an app addition: the panel shows it only in the slot details).
  The
  details list the part cooling, chamber and heat break fans in percent (`fanRows`; none without `fans`), and under
  the printer's firmware a quiet line when it is `newer` or `older` than the one the bridge was tested with
  (`firmwareNote`; nothing for `tested`, `unknown` or another status). `airduct_mode` is not read: its names are
  not confirmed yet. The **printer's own camera checks** (bridge `camera_checks`, AP-48, optional) are one row of the
  details, `Spaghetti on · Pause on (medium) · Monitoring on · First layer on · Plate on` (`cameraChecks`; a switch the
  printer does not name is left out); with the spaghetti detection off, or only its pause, that fact turns to the warn
  colour and one line says to switch it on at the printer's screen. Read only: nothing here changes the switches. **Plate warnings & plate scan (`plate-detection-pwa`):** a print paused with a `print_error` shows a warn
  notice on the job card with the code as the printer writes it (`0500-8051`, `formatPrintErrorCode`) beside the
  text: “Spaghetti detected” with what to do for the printer's camera check (`0300-8003`, `isSpaghettiCode`), for any
  other code but the plate warnings the bridge's own text (`print_error_message`, in the language the app
  asked for), the generic “Paused with a printer warning” only when the bridge has none. The two plate
  warnings – `0500-8051` the plate does not match the sliced one (naming the plate the camera saw,
  `detected_plate_type`), `0500-8062` the plate marker not detected – get “Ignore issue”: behind a confirmation that
  the printer then goes on with the plate on the bed (unlike at the panel, the admin may be away from the printer),
  `POST /api/printer/ignore` (time limit 20 s: the bridge waits up to 10 s for the printer to print again); any other
  code shows without the button. The plate card shows under the plate type select the plate the camera saw last
  (`detected_plate_id`/`_type`, refreshed by a print start or a scan: recognised, unread `00000`, or a marker the
  bridge does not know) and, while the printer is reachable and idle, “Detect plate”: enabled only with the plate
  confirmed clear and no active job, behind a confirmation (the printer homes and moves the bed for about a minute),
  `POST /api/plate/detect` (time limit 120 s: the scan takes up to 90 s and 5 s to settle); while it runs the select
  is disabled, and the toast says whether the bridge recognised the plate and set the plate type. A scan never changes
  the plate state. Rules in `client/lib/plateDetection.ts` (DOM-free), the mutations in `useBridgePrinterActions`
  (printer and queue refetched after each; their mutation keys keep an action busy on both tabs, since a scan outlasts
  a tab switch and the bridge refuses a second command). **Live connection** (bridge step 1.10;
  `client/lib/printerLive.ts`, DOM-free, with the WebSocket
  constructor and the ticket call injected; `useBridgePrinterLive` in `bridgeQueries.ts`): while the printer view
  is visible the app fetches a single-use ticket (`POST /api/printer/live/ticket`, 30 s) with `bridgeRequest`, opens
  `GET /api/printer/live?ticket=…` as a WebSocket (`ws(s)` from the bridge address, its path prefix kept) and writes
  every `snapshot` message – the same guard as the REST answer (`parsePrinterSnapshot`) – into the query below; other
  message types are ignored, a `heartbeat` only keeps the connection alive. 60 s without any message: dead, close and
  reconnect. After any close or failed ticket call: a NEW ticket and a pause of 1, 2, 4 … 30 s (reset by a
  connection that delivered a snapshot); close 1001 (the bridge stops): 2 s. A refused token (401/403) or a bridge
  without the live API (404) ends the attempts until the settings change; a snapshot of another version or one that
  does not fit does the same, and the REST call then shows the usual error. A hidden page closes the socket and a
  visible one opens it again. The page header shows `[live]` or `[polling]`. **Polling** (the fallback, only while
  the connection is not `live`, also for the navigation entry; key `['bridge', 'printer', revision]`,
  `useBridgePrinter` in `client/api/bridgeQueries.ts`, decided by `printerPollInterval`): the page every 5 s while
  visible and every 60 s in a hidden tab; 15 s while the bridge does not answer or cannot reach the printer; 60 s for an answer the
  app cannot read; none after a refused token (new settings start a new query). A failed call keeps the last
  snapshot: the page shows it under a notice with its time. States without a snapshot: not set up (a link to
  More › Printer), asking, and the error with its hints, a retry and the settings link; a `source` other than
  `printer` gets a “Simulated” / “Replay” marker. **Printer controls (`app-printer-controls`):** the job card carries
  `components/printer/PrinterControls.tsx` under the temperatures: while the printer works on a print (preparing,
  printing, paused) “Pause” or “Resume”, “Stop”, the speed level as a segmented control (silent, standard, sport,
  ludicrous) and the chamber light as a toggle button; without a print only the light. Each is enabled only when the
  bridge would take it (`client/lib/printerControls.ts`, DOM-free, the rules of the bridge's control read from the
  snapshot): the printer in sight – reachable, its last report since the connection and at most 10 s older than the
  snapshot (both times from the bridge's clock) – and the bridge answering the snapshot query (read from the query
  cache, no observer of its own); pause while printing or preparing, resume while paused, stop and speed while
  preparing, printing or paused, the light in any state; speed and light only when the snapshot carries
  `speed_level` / `chamber_light` (an older bridge: neither). Out of sight one line says why everything is off.
  `POST /api/printer/{pause,resume,stop,speed,light}` (`{ level }`, `{ on }`; speed is admin only), time limit 20 s
  (`BRIDGE_CONTROL_TIMEOUT_MS`: the bridge answers once a report shows the change, else 504 `timeout`). A command
  counts as done when the snapshot shows it: the mutations (`useBridgePrinterControls`, keys
  `['bridge', 'control', …]`) end only after printer and queue were fetched again, the buttons follow the snapshot
  (no optimistic state), the pressed one shows a spinner, and one command runs at a time, in both directions: the
  controls wait for “Ignore issue” or a plate scan, and “Ignore issue” waits for a command of the controls
  (`controlling` of `useBridgePrinterActions`); two clicks in the same task send one command (a ref set before the
  first `await`). Every refusal and timeout shows the bridge's own message as a toast. “Stop” asks first in a
  confirmation sheet that names the print (and says that a job of the queue ends as cancelled and the plate stays
  occupied): a job of the bridge's queue by its file as the queue tab shows it, but only when the queue data holds
  the job whose id the printer's name of the print carries (the bridge names the file on the stick
  `bonzai-<job id>-<stem>`; `queueJobIdOfPrint`), so a queue fetched at an earlier visit or a failed fetch never names
  another print; otherwise, and for a print of no queue job, the printer's own name (`printName`); the queue is
  fetched only while the sheet is open; a stop also ends a job of the queue as `CANCELLED` on the bridge, so the queue tab's cancel of the active
  job stays as it is. Resume after a plate warning lets the printer check the plate again; “Ignore issue” stays in the
  warning notice. **Extended control (AP-42, `extended-control-ui`, admin only):** the temperature tiles of the job card
  (`components/printer/PrinterTemperatures.tsx`) are buttons: nozzle and bed open a temperature sheet (a stepper in
  steps of 5 °C up to 300 / 110 °C, one preset per material of the spools in the AMS – the nozzle the middle of the
  slot's reported range, the bed from a table per material –, “Switch off” and “Heat to X °C”); a fourth tile, only
  when the snapshot carries `fans`, opens the part cooling fan (0–100 % in six steps, sent at once, no question). The
  slot sheet gets a filament section (`SlotFeedSection.tsx`): “Load A2” into an empty extruder, “Unload A1” for the
  loaded slot, each after a confirmation that names the temperature and the time. Heating always asks first and names
  the time the bridge switches the heater off (30 min, the bridge's heat hold); the tile shows that time from the
  snapshot's `heat_off_at` (an older bridge sends none, and the tile shows no time; none either while a print runs, which
  took the heaters). The rules live in
  `client/lib/extendedControl.ts` (DOM-free, `extendedControlState`): the printer in sight and the bridge answering
  as for the controls; heating only outside a print, outside a filament change (the snapshot's `filament_changing`, `ams_status` high
  byte 1: the P2S names no stage for a change outside a print; the stage only on an older bridge without the field) and with the plate `clear` (a notice
  then links to the plate clearance in the queue tab); switching off outside a print; the fan in any state, also during a
  print; loading and unloading outside a print and a filament change, a slot to load only when ready (state 11)
  with a reported temperature range and the extruder empty, the loaded slot to unload only with a reported range
  (the bridge refuses it otherwise), and neither while the AMS reads a tag in any slot (a tray's `reading`: the
  slot itself “not ready”, another one “the AMS is reading a spool”; the bridge's `requireAmsStill`). A control that does not apply is disabled with a bracket state
  and the reason, never hidden. `POST /api/printer/{temperature,fan,load,unload}` (`useBridgeExtendedControls`,
  same `['bridge', 'control', …]` key, so one command runs at a time across all controls); refusals the snapshot
  cannot foresee (a starting job, the AMS reading) arrive as the bridge's own message in a toast. The air duct switch
  (`/api/printer/airduct`) is built but off behind `AIRDUCT_CONTROL` until its mode names are confirmed at the
  printer; raw G-code stays out of the app; the touch panel gets none of these controls.
  **The filament ran out during the print** (owner's variant B, 2026-12-22): while a print is at work the page asks the
  bridge for its run-out (`GET /api/runout`, `useBridgeRunout`; the live `runout` message writes the same query, a
  404 of an older bridge ends it), and `components/printer/RunoutNotice.tsx` (texts and rules in
  `client/lib/runoutNow.ts`, DOM-free) says in the job card what happened: the state word is `[filament leer]` while
  no spool sits in the slot, the slot, its spool and since when; “War PLA Schwarz (F004) leer?” with two buttons (it
  blocks nothing, `PUT /api/runout/answer`, changeable until the print ends) – always the spool that ran out, by name
  and inventory code, with what the inventory would keep, never the one that feeds since –; which spool was pushed in when nobody scanned
  it (opens the slot sheet); the first other slot with the same filament ID, without a button, since how the printer
  goes on from it was never seen; a fitting new spool turns the box green and the resume into the next step; another
  colour is a hint. The external holder has words of its own (a spool is put on it, not pushed in). The resume is off
  only while the bridge would refuse it (`resume_blocked`: it knows the slot is empty and nothing stands in or feeds). When the printer went on from another slot by itself, the box is quiet: “A2 leer,
  weiter aus A4”. The slot's tile says what it takes, or which slot stands in. The touch panel shows the same from
  the same answer. The forecast before a start (`lib/runoutPrompt.ts`) is another thing.
  **Smart plug (AP-44):** the printer's plug is a Voltcraft SEM6000 that an MQTT bridge on the server
  owns (Home Assistant uses it too, and the plug takes one Bluetooth connection at a time); the bruno bridge reads it
  and switches it over MQTT, the app only talks to the bridge: `GET /api/plug` and `POST /api/plug/switch`
  (`{ state: "on" | "off" }`, time limit 15 s: the bridge waits up to 5 s for the plug to follow and answers 200,
  else 202 with the switch published), admin token; the live connection writes every `plug` message into the same
  query (`['bridge', 'plug', revision]`, `useBridgePlug`), polled besides every 10 s (the plug reports that often),
  every 60 s while live, not in a hidden tab, not at all after a 404 (a bridge before the plug), a refused token or
  an answer `configured: false`.
  `BridgePlugStatusSchema` in `src/shared/bridge.ts` mirrors `PlugStatus` of the bridge (`src/shared/plug.ts`) by
  hand, the client guard `isBridgePlugStatus` agrees with it (`bridge-plug.test.ts`); the fixed values are in
  `src/shared/printer.ts` (`BRIDGE_PLUG_*`). `components/printer/PlugCard.tsx` (texts and rules in
  `client/lib/plug.ts`, DOM-free) is the last card of the view (a plug state that comes after the snapshot moves
  nothing), only on a bridge with a plug (`configured`): the state word (`[an]`, `[aus]`, `[schaltet aus]` while a
  switch is `pending`, `[offline]`), the power now and today's kWh as tiles, voltage, current and frequency in one
  line, kWh with three decimals below 1 kWh (`kwhText`; the plug sends three), values older than the bridge trusts
  (`state_stale` 60 s, `energy_stale` 5 min) greyed with their time, the automatic off while it is due, and “plug
  offline” with why: no broker connection, the MQTT bridge offline, or it does not reach the plug. Switching on and
  off is a **hold of 2 s** (the owner's rule of 2026-12-18; the panel's plate hold is 1 s; `components/HoldButton.tsx`, the timing in
  `client/lib/hold.ts`, DOM-free and tested): a fill runs over the button while the finger, the mouse or Space/Enter
  is held, letting go early (or moving more than 16 px off) runs it back, and the action fires once when it is full;
  only a press that starts on the button holds, the press that completed a hold must lift before another starts, a
  hold in progress ends when the button is disabled or its action changes, and “2 s halten” is on the button and in
  its accessible name. No dialog. Both are disabled only while a switch is pending or the plug cannot be switched
  (`switch.unavailable`, or `can_on`/`can_off` false) – the reason stands under the switch. **The bridge's warnings
  never lock the off** (owner, 2026-12-19): `switch.off_warnings` (most important first: printing, a queue job
  active, hot, more than 60 W in the last 3 min, out of sight without fresh power values) stand under the switch
  as hints; while the printer may be printing (`switch.off_hold` `emergency`) the off is an **emergency stop behind
  a hold of 10 s** (“10 s halten – Not-Aus”, a strong red fill; `PLUG_OFF_HOLD_MS`), and only that hold sends
  `{"state":"off","emergency":true}`. A 409 `plug.off_needs_emergency` (the bridge saw the print before the app
  did) shows the bridge's text and turns the switch to the 10 s hold until the bridge's hold or the plug's state
  changes (`needsEmergencyHold`). An older bridge's `off_refused` is read as the reason of a disabled off with a
  normal hold. Every refusal (409 `conflict`, 503 `unavailable`, the plug's code in `details[0].path` – read only by
  `plugErrorCode` –) shows the bridge's own text (`details[0].message`, else its message) as a toast. With the printer out of reach
  and a fresh report of an off plug (`printerPoweredOff`; a printer that still reports is never “off”) the printer
  is off, not away: the page's notice says so instead of “not reachable”, the camera's place (the frame with a
  camera, the compact box without one: nothing moves) shows “Printer off” with the hold to switch on, and the job
  card shows `[aus]` and only what the bridge saw last – out of reach it keeps the last job (name, progress) with
  the state `unknown` (`lastKnownText`: “Zuletzt: bracket · 82 %, 22:25”) –, without figures, bar or controls. The
  navigation entry then shows a quiet “off” instead of the alarm of a printer out of reach (`navPrinter`; the plug
  read from the query cache without polling of its own, only an answer of the last 60 s, `freshPlugForNav`).
  **Power off after the print** (owner 2026-12-19: never an automatic off by idle time, a switch per job instead):
  the bridge keeps `power_off_after` on the job and switches the plug off once a job that has it ends `COMPLETED` and
  the nozzle has cooled down – not while another released job follows. The app shows the switch
  (`components/printer/PowerOffAfterSwitch.tsx`, rules in `client/lib/powerOffAfter.ts`, DOM-free and tested) only
  with a plug (`configured`) and on a bridge whose jobs carry the field (an older one: no switch), for a job that has
  not ended (`powerOffAfterOffered`): on every queued and the active job card and in the status block beside the
  controls while the printer works (the queue read for it every 30 s then, `useBridgeActiveJob`; the row keeps its
  place from the first paint – a waiting switch until the queue answers; before the plug's first answer by what this
  device saw last of the bridge, `bridgeMemory` –, so nothing below it moves; a print
  that did not come from the queue gets the muted line “Only for jobs from the queue.” in its place), each change at once by `PUT /api/jobs/{id}/power-off-after` (`{ "value": … }`, also
  while it prints; 409 for an ended job, as a toast with the bridge's text); and in the plate sheet with the picked
  job, off unless the job had it on, sent with its release (`power_off_after` in the release body, only when the switch
  was shown – the bridge's body is strict; `releasePowerOffAfter`), or live for the released job that starts next.
  Under the switch: “Switches off once the nozzle has cooled down.”, and while it is on and another job is released
  to follow – for the job at work any other, for a queued job only one behind it in queue order (one ahead of it is
  over by then) –, “Skipped while another job is released to follow.” (`otherJobReleased`). **Print queue & plate clearance (AP-26, `plate-type-in-app`):** a second tab
  “Print queue” (`/admin/printer?tab=queue`, `components/printer/BridgeQueueView.tsx`, `BridgePlateCard.tsx`,
  `BridgeJobCard.tsx`, `BridgeThumbnail.tsx`; pure helpers in `client/lib/bridgeQueue.ts`) shows the bridge's
  machine queue (`GET /api/queue`, polled every 3 s while visible by `useBridgeQueue`, stopped when hidden,
  refetched after every action while the live printer snapshot keeps running across tabs). The plate card shows
  the plate state (`clear`/`occupied`/`unknown`, since when), the scheduler decision in plain words, a build
  plate selector (`PUT /api/plate/type` with the canonical types from `src/shared/printer.ts`; every plate type is
  shown by its English original name in both languages, `PLATE_TYPE_NAMES`, as on the panel – owner 2026-12-19 –,
  never confirming clearance), and “Plate is clear” (`POST /api/plate/confirm`) behind a deliberate confirmation sheet with a
  warning, required check box and optional outcome for the last ended job. Each job card fetches its PNG preview
  with the admin token as a `Blob` (`bridgeBlobRequest` → object URL, given back when it is not shown any more), and
  again when the job's `thumbnail_version` changes (the bridge replaces the picture some seconds after the upload; the
  one before stays until then; the version is in the address, so the browser keeps the picture), shows plate/time/weight/nozzle/plate-type
  facts, filaments with colour swatch and resolved AMS/external slot (`A1`..`A4`, `B1`..`B4`, AMS HT `HT1`…, `Ext`, `unused`
  from `print_mapping`), pre-flight status plus detailed blockers/warnings when `preflight_result` is present,
  for a `FAILED` job the printer's error it keeps (`print_error`, `printErrorView`; the panel's variant C, owner
  2026-12-20): the code (`0300-8014`) beside the state word, the printer's text as the red line (else the bridge's
  `failure_reason`), and behind “Error details” a red box with the code and its text and the HMS entries active then
  (texts in the language of the request; a code without a text stands alone),
  and state-gated actions (release only when on hold and passed, hold, cancel, move up/down, requeue ended jobs,
  delete queued/ended jobs, plus `POST /api/jobs/{id}/preflight`, hidden when `preflight_result` is absent – an
  older bridge). The bridge's queue runner starts the next released job as soon as the plate is confirmed clear:
  the confirmation sheet names that job. When no job is released, the sheet offers “Start a job afterwards”
  (`plate-confirm-and-start`; `PlateConfirmJobPicker.tsx`, pure helpers in `client/lib/plateConfirmStart.ts`):
  “Only confirm the plate” (the default, chosen again each time the sheet opens) or one of the queued jobs on hold
  whose pre-flight passed (`startableJobs`, queue order; thumbnail, file name, plate/time/weight and its pre-flight
  warnings), as native radio buttons. With a job picked the submit reads “Confirm and start”, and the app first
  releases the job (`POST /api/jobs/{id}/release`, which runs the release pre-flight again) and confirms the plate
  only once the release went through (`confirmPlateAndStart`), so the runner starts the job at once. A refused
  release leaves the plate unconfirmed: the sheet stays open with the bridge's message and the blockers (from the
  refusal's `details`, else the job's fresh `preflight_result`), and the choice is back on “only confirm” (a job
  no longer startable is no longer offered). A confirmation that fails after the release puts the job back on hold
  (`POST /api/jobs/{id}/hold`, best effort: it was released only together with this confirmation, and would
  otherwise start at the next confirmation from anywhere); when the hold fails too, the sheet says so and points
  to the queue (the confirmation may have gone through after all, and the job may be starting). The check box stays required in every case, and across both steps the sheet is pending and cannot be
  closed or changed. Cancelling a starting, printing or paused job stops it on the printer at
  once; while the stop is not confirmed (`cancel_requested`) the button stays as “Send stop again” (the bridge
  sends `stop` again). A job the bridge put back on hold shows its `hold_reason`. Every action refetches the queue,
  also a refused one (a 404 means the job is gone; its message is shown like any other refusal); buttons are busy
  per job. Status- and reason-like fields (job status, pre-flight state, failure/hold/wait reasons, outcome,
  pre-flight phase/scope) accept any string, so a newer bridge's value gets a neutral fallback text (an unknown job
  status: no actions) instead of the whole tab failing. The app never starts a print directly (it releases jobs
  and confirms the plate; the bridge decides); finished/cancelled jobs stay collapsed below. **Jobs whose file is
  gone** (bridge `has_file`, `ended_total`): the bridge keeps the files of the newest ended jobs only; for an ended
  job with `has_file: false` “Queue again” is greyed out with the hint to upload the file again (`jobActions`), and
  a 409 of the requeue still shows the bridge's text. `GET /api/queue` lists the newest 50 ended jobs: the count
  beside “Finished & cancelled” is `ended_total` (`endedJobsCount`), and the open list says “The newest 50 of n”.
  No “load more” (`?ended=`): an older job's file is gone anyway, and its print stays in the bridge's history.
  Either field absent (an older bridge): as before. **A release applies to what was seen** (bridge
  `release-seen-mapping`, to-do `release-seen-clients`): every job carries `preflight_fingerprint`, and every release
  – the card's button and the plate sheet's “Confirm and start” – sends it as `{ "preflight_fingerprint": "…" }`,
  taken from the same job object the chips and warnings were drawn from (`releaseRequestBody`; the card hands its
  job to `onRelease`). A 409 that carries `job` (`ReleaseConflict`: the fresh pre-flight maps the filaments
  differently, found another spool in a mapped slot or a new warning; `BridgeError.job`, `releaseRefusal`) puts that
  job into the queue at once (`withJob` in the mutation's `onError`, a poll on its way is cancelled): new chips,
  warnings and value; the card shows the bridge's message as its note (until the next action on it), and releasing
  again sends the new value. A 409 with `preflight.<code>` details stays the blocked case, any other refusal a toast.
  **The run-out prompt** (to-do `release-runout-prompt`, bridge PR 134, owner 2026-12-19): every release – the card's
  button and the plate sheet's “Confirm and start” – sends `acknowledge_runout: false`; a job expected to empty the
  spool in one of its slots, counting the jobs before it on the same slot, comes back as a 409 with the forecast
  (`runout`: `{ target, remaining_grams, needed_grams, ahead_grams, estimated }`; `BridgeError.runout`,
  `runoutRefusal`), and the app asks once more in its confirm dialog (`components/printer/RunoutPrompt.tsx`, texts
  and the flow in `client/lib/runoutPrompt.ts`, DOM-free and tested): per spool the spool's colour, the slot and the
  filament from the printer snapshot the page already holds (the slot's name, else its material), what is left and
  what the queue needs (“A3 · PLA Matte: about 350 g left, the queue needs about 390 g”, the job's own wording with
  nothing ahead, “(AMS estimate)” for a Bambu spool's estimate, grams by `jobWeightText`), and that the spool can be
  swapped during the print, worded as on the touch panel. The bridge keeps a reserve of 20 g (owner, 2026-12-19): a
  spool that holds with 20 g or less to spare comes with `tight: true`, its line ends “– tight, 20 g or less to
  spare” (“– knapp, höchstens 20 g Reserve”), and when every spool named is only tight the title says “A spool will
  likely get tight” (`runoutTitle`); a bridge from before the reserve never sends the mark. “Release anyway” (“Start anyway” in the plate sheet, where
  the prompt opens over the sheet) sends the same release with `acknowledge_runout: true` (`releaseWithRunoutPrompt`);
  Cancel leaves the job on hold (in the plate sheet nothing is confirmed and the sheet stays as it was:
  `RELEASE_CANCELLED`, step `cancelled`). The forecast never blocks, and a refusal of the confirmed release is handled
  as any other. A bridge from before the prompt refuses the unknown field (its release body is strict: 400
  `validation_error`), and `bridgeApi.releaseJob` sends the release again without it: released as before, no prompt.
  **The plate check after a release** (to-do `release-plate-clearance-prompt`, owner 2026-12-20): once the card's
  release went through (after the run-out prompt, when the bridge asked one), the app reads the queue again; when the
  bridge's fresh decision waits for the plate (`plate_occupied` or `plate_unknown`: `decide()` names an active job and
  a printer out of sight or at work first), the released job is the one it starts after the confirmation, and the
  page's live snapshot still lets the plate be confirmed (`jobWaitingForPlate` in `client/lib/bridgeQueue.ts`), the
  plate sheet opens at once instead of the toast (`BridgePlateCard`'s `sheetRequest`) – unless a dialog is open
  (cancel, delete, the run-out prompt, the upload sheet, the plate scan's confirmation or the plate sheet itself, whose
  ticked box would be lost: then the toast), and so also when the queue cannot be read or another released job starts first. It closes by itself once
  its job no longer waits (confirmed on the panel, held, started), and its confirmation is off while the plate may
  not be confirmed (`canConfirmPlate`). Titled “Check the plate”,
  with the camera, the teal line ““x” is released and starts once the plate is confirmed clear.”, the required check
  box, “Confirm plate clear” and “Later” in Cancel's place. It only asks: the plate becomes clear by the person's
  check box and confirmation alone. While a released job waits for the plate this way – after “Later”, or released
  on the panel or another device – its card shows a teal “Waits for the plate” bar with “Check plate” (opens the
  plate sheet as the card's own button does), and the plate card has the teal border.
  A job without the field (an older bridge): a release without a body, as before; the switch “power off after the
  print” goes into the same body (`power_off_after`, see the smart plug). The chips draw “file colour →
  slot colour” when the result keeps what the mapped slot held (`preflight_result.filaments`: `target_color_hex`, and
  `target_material` only when it differs from the file's; `filamentTargetView`), in the existing chip and swatch.
  **The chosen spools of a job** (`app-job-chosen-spools`): a job sliced on the bridge keeps the spool a person chose
  per filament (`filament_spools`), and every pre-flight looks up its slot. The chip names that spool with the code on
  its label (`chosenSpoolLabel`; not where a slot set by hand comes first). One that moved is a quiet note
  (`preflight_result.notes`, while the job is queued). One that is in no slot blocks the job (`spool_not_loaded`): the
  other filaments keep showing their slots, from their own `status` and `target`, as long as the job waits for a spool
  and nothing else (`jobFilamentSlot`, the panel's rule), and the blocker offers the loaded spools of the same kind
  (`substitutes`), one button each, only on hold (`spoolTakes`). Taking one is `PATCH /api/jobs/{id}` with
  `filament_spools`; the answer is shown at once, and the job stays on hold for a release of its own. A bridge without
  these fields: the card as before.
  **Upload into the
  queue (`app-upload-to-bridge`):** “Upload” beside the title of the queued jobs opens a sheet
  (`components/printer/BridgeUploadSheet.tsx`; pure helpers in `client/lib/bridgeUpload.ts`): a file picker for
  `.3mf`, then checks before anything is sent – the name must end in `.gcode.3mf` (a project `.3mf` is not
  sliced), and the size at most 256 MiB (`BRIDGE_UPLOAD_MAX_BYTES` in `src/shared/printer.ts`, the bridge's fixed
  limit: for a larger body the bridge answers 413 before reading it and the connection closes, which a browser
  that is still sending reports as a network error). The plate: the bridge takes it as the form field `plate` and
  refuses a file with several sliced plates without one, so the app reads them first from the ZIP's central
  directory (`readSlicedPlates`: only the end of the file through `Blob.slice`, never the whole file; a plate is
  sliced when `Metadata/plate_N.gcode` is not empty, as the bridge parses it). Several plates: the admin chooses one
  (chips, required); one plate: shown, nothing sent (the bridge takes it); not readable (not a ZIP, ZIP64): nothing
  sent, the bridge decides and says why. The upload goes from this browser straight to the bridge
  (`bridgeApi.uploadJob` → `POST /api/jobs`, `multipart/form-data` with `file` and `plate`; `request_id` is
  supported by the client but not offered yet) through XMLHttpRequest, because `fetch` cannot report the progress
  of a request body: the same headers as `bridgeRequest` (token, `Accept-Language`), no cookies, no Content-Type of
  its own (the boundary). A progress bar with percent and bytes; while the file is sent “Cancel upload” aborts it
  (as does leaving the page) and nothing is queued; the sheet cannot be closed otherwise while it runs. Once the last
  byte is sent (the progress event with all bytes, or `upload.onload`) there is no cancel any more and the sheet says the step cannot be cancelled: the
  bridge has the file and may queue it whatever the app does. No fixed time limit (a large file over the phone takes
  minutes): 60 s without progress count as `timeout` (`BRIDGE_UPLOAD_STALL_MS`). After the last byte, no answer in
  60 s, a lost connection or leaving the page end in `UploadUnconfirmedError` instead: the sheet closes onto the
  queue, fetched again, with a long toast that the bridge received the file without answering and the job may be
  there already – look before uploading it again (no duplicate by a hasty retry). Every refusal shows the bridge's own message in the sheet (not a sliced file, damaged
  archive, plate missing …), which stays open to pick another file. On success a toast, the sheet closes once the
  queue is fetched again (`useBridgeUpload`), and the job is there on hold with its pre-flight `pending`; the bridge
  runs that pre-flight by itself as soon as it sees the printer. **Spools in the AMS slots (AP-33):** every tray tile of the status tab and the
  external spool get a line under the printer's values
  (`components/printer/SlotSpoolLine.tsx`): the spool of the app assigned to the slot – its name links to the
  inventory item (`/item/{spool_id}`, the same id) – with the grams left, or a hint (`not read yet` for an
  `unverified` slot, `Bambu spool unknown`, `no spool assigned`; an empty slot without a spool shows no line), and a
  pencil button that opens the slot sheet (`SlotSheet.tsx`). Data: `GET /api/slots` (`useBridgeSlots`, key
  `['bridge', 'slots', revision]`), **except the grams left**: those come from the app's own inventory, the cached
  full list (`useSpoolWeights`, `withInventoryWeights` in `client/lib/slots.ts`; the picker's spools too), so a
  weighing shows at once and the bridge's copy, which may be minutes old, does not count; a spool the list does not
  hold keeps the bridge's grams. When the bridge says other grams than the list, the list is read again, once: a page
  that stays open so learns of a weighing on another device (`differingWeights`). The spools a run-out can go on with
  take their grams from there, too (`runoutWithWeights`). The live connection writes every `slots` message (sent by the bridge after each
  change of an assignment, and once after connecting) into that query (`onSlots` in `client/lib/printerLive.ts`;
  a list that fails the guard is ignored, the connection goes on); what the printer reports (a spool pushed in, a
  slot read, the feeding slot) changes without such a message, so the query is fetched again whenever the snapshot's
  tray signature changes (`traySignature`) and polled besides: 10 s without the live connection, 30 s with it or
  after a failure, nothing in a hidden tab, after a refused token or for a bridge without the slot API (404: the
  tiles look as before). **Slot values that are not the printer's now** (bridge `fresh`, `stale_since`,
  `stale_reason` on `GET /api/slots` and the live `slots` message; the query keeps them, `slotListOf`): with
  `fresh: false` the tiles and the external spool stay but are greyed, the first AMS card says why and since when
  (`staleSlotsText`: “Waiting for the AMS's state from the printer” for `awaiting_slots` – never “printer
  unreachable”, the printer reports, only not its slots yet –, “Printer not reachable”, “No report from the
  printer”, “Not yet heard from the printer”; “as of 19:42” from `stale_since`), and the sheet shows the same
  line and offers no assigning or linking until the values are fresh. A 503 whose `details[0].path` is
  `slots.awaiting_slots` (`isSlotsAwaitedError`) is a passing hint (an info toast, a plain note in the progress),
  not an error. Without `fresh` (an older bridge): as before. The sheet shows what the printer reports (material, colour, filament ID, K profile, Bambu
  spool), the assigned spool (source, since when, a link to the inventory) and the hints, and offers: **assign /
  change** – a picker over the bridge's spool copy (`GET /api/spools?limit=200`, `useBridgeSpools` while open,
  filtered in the browser by every word of the search in name, material, colour, code and maker, the slot's
  reported material first, then by name; marks the current spool and one that sits in another slot and moves); for
  an original Bambu spool only the spool whose `bambu_tray_uuid` is the slot's `tray_uuid` (the bridge refuses
  others); confirm → `PUT /api/slots/{ams_id}/{tray_id}` with a time limit of 40 s (the bridge waits up to 10 s
  for the write, 5 s for the K profiles, 10 s for their selection) and a progress of two steps: “write the slot ·
  the printer confirms” is done as soon as the live snapshot shows the spool's material and colour in the slot (or
  with the answer when the slot showed them before), then “select the K profile” until the answer; the outcome names
  the K profile (`set`/`unchanged`: its name, `default`: printer default with the reason – none or several profiles
  for the filament ID and the nozzle –, `failed`: a warning that the values are written and the profile has to be
  selected at the printer; a Bambu spool: the printer keeps its own). Closing the sheet lets it run on (a toast
  reports the end). **Link** – for an unknown original Bambu spool (or a Bambu slot no spool matches): pick a spool
  (only those without a Bambu spool ID, as on the touch panel: an ID is removed on the spool's page first) →
  `POST /api/spools/{id}/link` with `{ bambu_tray_uuid }`; the bridge then assigns it by itself with the next report.
  It refuses a spool that got another ID meanwhile (`spools.already_linked`); the app says so in its own words,
  because the bridge's offer its `replace`, which the app never sends. **Remove** – after an inline confirmation `DELETE
  /api/slots/{ams_id}/{tray_id}` (nothing goes to the printer). Assigning is disabled with the reason when the
  slot feeds the extruder, is empty, is still being read (AMS `state` not 11 or tag fields not reported), or the
  printer reports nothing for it (the bridge's own checks, `slotAssignBlock` in `client/lib/slots.ts`); every
  refusal of the bridge shows its own localised message (`bridgeActionErrorMessage`). Contract: `BridgeSlot*`,
  `BridgeSpool*`, `BridgeKProfileResult` in `src/shared/bridge.ts`, tolerant like the queue (sources, statuses and
  reasons any string with a fallback text, colours any string – only what passes `FILAMENT_COLOR_HEX` is drawn –,
  `unverified` optional for an older bridge). **The slot in the inventory:** the list and the item page ask the
  same query (`useSpoolSlots` in `client/lib/inventory/`, without a tray signature, so it polls as above) and join
  it in the browser (`slotBadges`/`itemSlot`, `lib/inventory/slotBadges.ts`): a filament item whose id is a slot's
  `assignment.spool_id` gets a badge with the slot named by `slotLabel` (A1 … A4, B1 … with a second AMS, HT1; the
  external holder as `Ext`, as the queue's filament chips write it, its full name in the title and for screen
  readers: `slotBadgeText`) – accent soft like the active AMS slot, in the card's location line with a negative
  margin so that no card grows when the answer comes (measured at 360 px: every card the same height with and
  without, the location keeps at least `min-w-12`, about six letters, beside a badge and the “Running low” chip).
  The item page has a line of fixed height under the location (“since … · assigned by hand / recognised by its
  Bambu spool ID”, one line, cut with the whole text as its title; “Not in the printer” once a fresh answer has
  none): it is there from the start whenever a bridge is set up on this device, so the answer fills it and nothing
  below moves under the finger (a page opened by a QR scan); without a bridge, no line. Whether the AMS has read the
  spool stays in the printer view's slot sheet, which explains it. A slot the printer reports empty gets no badge.
  Nothing waits for the bridge: no bridge on this device (every non-admin), not reachable, a refused token or an
  old bridge without the route → no badge and no error. Never a stale badge: an answer counts
  for 45 s (`SLOT_BADGE_MAX_AGE_MS`; polled every 10 s, so one missed poll does not drop it), and not at all once a
  request failed after it; a clock checks the age every 15 s and when the page is shown again, so a bridge that
  stops answering while the page is open drops the badges at its first failed request, at the latest after 45 s.
  No filter “in the AMS”: its chip would appear late and could wrap the chip row on the desktop, moving the list.
  **Navigation:** admins have a printer entry (rail and tab bar; on the
  phone the users moved to “More” to keep five tabs). It carries the status of the bridge and the printer
  (`usePrinterNav`, `navPrinter`): the same snapshot query every 30 s while visible (nothing in a hidden tab), the
  status from it once asked and from the health check (every 60 s) before; in the rail a light with the progress
  while a print runs, on the tab a dot while something runs or something is wrong (bridge unreachable or not
  allowed by the browser, token refused, printer unreachable, paused, failed). The page header shows the status light, a link to the settings.
- **Camera for friends** (camera-for-friends; permissions `camera.own` and `camera.always`): people who are not
  admins watch through the app, not the VPN – the Realtime player (`client/lib/realtimeCamera.ts`) in the shared
  frame (`components/camera/RealtimeCamera.tsx`, quality by layout as above; it runs only while the page is visible;
  `connecting`/`waiting` show the spinner, `error` a line – the player tries again by itself, “Try now” at once –,
  `denied` hides it). The rules are DOM-free
  in `client/lib/liveCamera.ts` (tested in `live-camera.test.ts`, the components in `friends-camera.test.tsx`):
  - On the page of an own request (`components/camera/RequestCamera.tsx`, above the progress card) for its owner
    with `camera.own` (or `camera.always`; not admins, who have the printer view) while it prepares, prints or
    pauses, while it is `printing` at all, and until 10 min after its last print ended (`requestCameraWindow`:
    the latest `machine.jobs[].ended_at` or `finished_at`; the page renders again when that window closes). It is
    the client's guess; the Worker decides and `denied` hides the camera. The progress card then shows the colour
    of the filament that prints (`GET /api/camera/status` through `useCameraStatus`, every 15 s; `filament_hex`
    when `own_request_id` is the request and the status is not `stale`).
  - The Camera tab (`/camera`, `pages/CameraPage.tsx`, a lazy chunk) for `camera.always`, not for admins (an admin
    who opens the address goes to the printer view): the live picture of the printer and below it the printer's
    status from `GET /api/camera/status` (every 15 s) – idle or offline in one line; `stale` as “no signal” with
    the last report and no figure; otherwise the progress card's figures (“as of” and the last report are the
    app's `updated_at`, else the time of the answer: the bridge's clock is no fact here) with the filament's
    colour. Whose print runs it never says; when it is the viewer's own request it says so and links to it. With the inventory and the camera five tabs share the phone's bar, and “My jobs” takes its short
    label as the admins' does.
  - Who watches: `BridgeHub` sends the bridge `camera.viewers` after its `hello` and whenever somebody starts or
    stops (section 2.3 of `docs/CAMERA_CHANNEL.md` in the main repository), one entry per person with the name, whether
    they are an admin and since when; somebody back within 60 s keeps their start. The object stores ids and times
    only, 60 s longer than somebody watches, and reads names and roles from D1 for the message
    (`worker/services/camera/viewers.ts`, tested in `test/api/cameraViewers.test.ts`). No viewer ever sees the list.
- **Layer preview (admins, AP-61):** the check step of the slicing view shows the bridge's preview of a sliced
  print (`GET /api/slicings/{id}/preview`, a file in the format BLP v1, described in `src/shared/slicing.ts` and the
  bridge's OpenAPI document; the bridge's writer `src/services/slicing/preview.ts` is the reference). The app's own
  reader `client/lib/blp.ts` (DOM-free, tested in `blp.test.ts` against a small writer of the tests' own) checks the
  file – the magic, major version 1 (another is refused), the JSON header by a guard that agrees with
  `SlicingPreviewHeaderSchema` (`src/shared/bridgeSlicing.ts`; keys of a newer minor pass), and that the layers'
  blocks fit – walks a layer's paths (LEB128 varints, zigzag, each path relative to the one before it in the layer)
  and packs every segment into one `Int16Array` (x, y, z in steps, the feature id plus 32 × a shade from a fixed light)
  with the draw range per layer; a feature id from a newer bridge counts as `other`. A gzipped file (magic `1f 8b`)
  is unpacked with `DecompressionStream`; the browser itself unpacks a `Content-Encoding: gzip` answer. Hostile
  input is bounded: a layer's point and path counts must fit its block (a point takes at least 2 bytes, a path 7, a
  path has at least 2 points), so they cannot ask for a huge buffer, and the body and its unpacking are read through
  a counting reader (`readCapped`) that stops above 64 MiB (`BLP_MAX_BYTES`).
  `components/slicing/LayerPreview.tsx` (lazy with three.js, `lib/bed3d.ts` + `lib/blpScene.ts`) draws it: one
  `LineSegments` with a small `RawShaderMaterial` (the colours per feature as uniforms, values after OrcaSlicer's
  preview legend with the supports in the app's teal), the slider is the draw range – the layers above the current
  one are not drawn, the ones below are dimmed, the current one is drawn again as flat ribbons at its real line width;
  at the top the whole print shows undimmed. `LayerPreviewControls.tsx` (no three.js; tested in
  `layer-preview-controls.test.tsx`) holds a chip per group the print has (walls with skirt, brim, prime tower and
  `other`; infill with the surfaces, bridges, gap fill and ironing; supports), the upright slider at the right edge
  and the readout `Layer 240/480 · Z 48.00 mm` with a step back and forth. The scene draws only when something
  changed, and frames the print in the part of the screen the page's header and sheet leave free. A print of several
  filaments (`kind` = feature + 32 × filament) shows the filaments' colours instead of the features'
  (`filamentColors` in `lib/blp.ts`: nearly black and white ones a little off, so that lines stay apart), and its
  chips lose their colour strip.
- **Slicing view (admins, AP-61; `pages/SlicingPage.tsx`, lazy, route `/admin/job/:id/slice/:fileId`):** "Print
  now" sits on the row of each STL and unsliced 3MF project of a 3D request (`isSliceableModel` in
  `components/FileList.tsx`; one slicing takes one STL or one plate, see “3MF projects”), only for an admin whose bridge says `slicing: true` in `GET /api/health`. The view is full screen: set up (the model on
  the plate in `components/slicing/SlicingStage.tsx`, three.js; the turn tools – axis, step, ±, lay on a face, auto –
  in `TurnTools.tsx`; spool, profile and plate in a dock with bottom sheets on the phone and a column of 440 px from
  1024 px) and check (the layer preview above, time, grams, warnings). The browser talks to the bridge directly with
  the device's bridge settings (`api/slicing.ts`, hand-written guards that agree with the zod schemas of
  `src/shared/bridgeSlicing.ts`, tested in `slicing.test.ts`; queries in `api/slicingQueries.ts`):
  `GET /api/slicing/profiles`, `POST /api/slicings` (request, file, profile, the spool's slot, the turn as angles
  about X, then Y, then Z – the view keeps a quaternion, `lib/slicing.ts` – or `orient`), `GET /api/slicings/{id}`
  followed by the live connection's `slicing` messages (`onOther` in `lib/printerLive.ts`, `subscribeLiveMessages`
  in `bridgeQueries.ts`) and polled every 2 s without it, `POST /api/slicings/{id}/cancel`, the preview. The
  bridge keeps slicing when the view is left; opening it again resumes a slicing under way, the one in the address
  (`?slicing=`) or the newest result whose job is still in the queue (`slicingToResume`). There is no percentage:
  the state, the bytes fetched and the time since the state began. Profiles: the bridge lists OrcaSlicer's presets for the P2S
  and the printer's nozzle (its `nozzle`, shown in the dock as information, `NozzleInfo.tsx`, "HF" for a high-flow
  one), as facets layer height (the number only) × variant (High Quality, Balanced Quality, Standard, OrcaSlicer's
  names in both languages) × tree supports; combinations the server does not have are disabled, and a layer height
  with one variant takes it (`settleFacets`). The bridge's `variant` and `tree_supports`; from a bridge before the
  nozzle's profiles its `speed`, then the name or the inherited system preset. The summary (dock and check step)
  names the preset as OrcaSlicer does, built from layer height and variant ("0.16 mm High Quality", never the
  server's file name with "@BBL P2S … (server)"), tree supports on their own line; an own profile by its name, with
  the preset it builds on small below. A nozzle the bridge does not know fully (`known` false) shows "unknown" with the hint to switch the printer on once, or, when only its kind (standard or high flow) cannot be read, its diameter with "kind unknown"; the list is then empty and Slice stays off, and the bridge's `machine: null` that comes with it does not block the page. A result whose profile the list no longer has is named from the profile's name the same way, never by the file name. An own profile with normal supports says "Supports". The
  bridge refuses a slicing for an unknown nozzle or a profile of another nozzle with 409 `conflict`
  (`slicing.nozzle_unknown`, `slicing.profile_wrong_nozzle` in `details[0].path`, the text in the message), shown
  as any refused request. The owner's own profiles come below, a search once there are more
  than eight; the last one used is remembered on the device, and a profile no longer listed (another nozzle) falls
  back to the default (0.20 mm High Quality with tree supports, else the nozzle's middle layer height). Flat faces for
  "lay on a face" come from `lib/slicingFaces.ts` (triangles merged by normal and plane in one pass over typed arrays,
  the largest three offered, a tap on the model picks one). The plate type is the bridge's (`PUT /api/plate/type`, `PlatePicker.tsx`): it
  refuses to slice without one. **Safety:** the result is an ordinary job of the bridge's queue, on hold; the view
  never releases or starts it – "Release in the queue" leads to the queue's own release flow with its pre-flight
  and plate confirmation. Slicing again (another spool for a short one – only a warning –, other settings) names
  the previous result's job as `replaces_job_id` (`startSlicing` in `api/slicing.ts`): the bridge deletes it inside
  the queue's transaction when the new result is imported, only while it still waits on hold; a refused start, a
  failed or cancelled slicing never touch it, and a job released, started or ended meanwhile stays, with the warning
  `replaced_job_kept` in the check step. The model is loaded only once nothing blocks the
  view and is aborted when the view is left; the route is keyed on request and file. Powering the printer on,
  the camera's plate check and its boot belong to AP-62. Push when a slicing is done: not yet (the bridge sends no
  notice for it).
- **Copies on both slicing pages (`components/slicing/Copies.tsx`):** how often the model, or the whole plate of a project,
  is printed at once; OrcaSlicer arranges the copies. Shown when the bridge's `max_copies` is above 1. It starts at the
  request's quantity (at 1 for a plate with several objects, because the quantity does not say how often the plate is
  meant), and a slicing that is opened again brings its own number. When not all fit, the bridge ends the slicing with
  `copies_do_not_fit`; the way back to the set-up puts in the number that does (`copiesThatFit` in
  `src/shared/slicing.ts`). The result and the request's cards name the number, as the figures are those of all copies.
- **Further models on the plate (`components/slicing/OtherModels.tsx`):** the request's other STLs, each with a number, 0
  unless chosen; a section of the desktop column, a row of the phone's dock that opens a sheet. Shown beside an STL when
  the bridge's `max_models` is above 1. `useOtherModels` keeps the numbers within `max_models` and, together with the
  copies, `max_copies`. They lie as in their files: the 3D view holds and turns only the page's own model, and the hint
  below says so. The Worker checks that they are STLs of the request (`others` in `params_json`); a deleted one takes the
  result with it (`printsFile` in `services/userSlicing.ts`). The result and the request's cards name them (`OthersLine`).
- **The files of a request (`components/FileList.tsx`):** a tap on a model opens its 3D preview; the download is a
  button of its own beside it. What has no preview (PDFs, STEP files) is downloaded with a tap.
- **3MF projects on both slicing pages (`docs/SLICING_3MF.md` in the umbrella repo; migration 0019):** an unsliced
  project (`.3mf`, `.stl.3mf`) is sliced plate by plate, with its cut-outs and a filament per colour. The bridge's
  `model_formats` and `max_filaments` say what it can; without them (`SLICING_OLD_BRIDGE`) only an STL in one
  filament is offered. A sliced file (`isSlicedFile`) belongs in the queue's upload and says so.
  - **The reader** (`client/lib/project/`): `openProject` reads the file in a module worker of its own (`index.ts`,
    `worker.ts`), which lives as long as the page looks at the file. The page gets `Project`: plates, colours, plans
    and hints, nothing that grows with the triangles. The shapes (`ProjectShapes`) stay in the worker, which makes the
    triangles of a plate when it is chosen (`draw`); reading or drawing without a sign for a minute is given up.
    `archive.ts` reads the ZIP's directory and inflates with `DecompressionStream`, `xml.ts` is a small streaming XML
    reader without entities and DOCTYPE, `paint.ts` the painted colours of a triangle, `read.ts` puts plates, part
    kinds, colours, pictures and the author's settings together, `matrix.ts` and `geometry.ts` the places and the
    triangles. The limits are the bridge's: entries and bytes unpacked, tags and attributes, objects and components in
    all, parts, and **parts times placements** – a file of 79 KB once held up the page for 72 s. What is measured of a
    mesh (its box) is measured once; a plate is written in one pass over its triangles. A project of more than two
    million triangles is not drawn but can be sliced. What the reader finds is only shown: **the bridge reads the file
    itself and decides.** Refusals carry the bridge's codes (`error.ts`); one for what only PrusaSlicer writes has a
    text of its own.
  - **Rules both halves share:** a plain 3MF whose objects stand on each other is one object with several parts (CAD
    programs write bodies like that); an object without triangles is left out; settings that name a part the model
    lacks make it `project_invalid`; the settings files are found in any case. A turn goes about x, y and z in this
    order, after the author's own (`quatOfRotation`; the test has the bridge's cases).
  - **The example projects** (`src/shared/example-projects.ts`, the same file as in the bridge, with a SHA-256 a test
    in each repo compares): made-up files with what a reader has to find in each. The reader is tested against all of
    them. Whoever changes one copies the file into the other repo.
  - **The page:** `useSliceModel.ts` fetches and reads, `ProjectPlates.tsx` picks the plate (only with several; `?plate=`
    in the address), `SlicingStage.tsx` draws the plate in the colours of the chosen filaments and the cut-outs
    see-through in the warning colour (`CutOutNote`). Turning and laying down only with a single object on the plate.
    `ColourRows.tsx` with `useColours.ts` has a row per colour and the switch “Print in one colour”; the proposal is
    `lib/projectColours.ts` (the nearest colour in CIE Lab, one material for all, spools in the AMS first for admins,
    at most `max_filaments`). An admin reads “not in the AMS” where a spool has to be loaded; friends never see what
    is in the AMS. `FilamentAmounts.tsx` shows the grams per filament with the purged part and the number of changes.
    `AuthorSettings.tsx` shows the author's settings and what is **not taken over** (settings of single parts, changes
    at a layer, colours in the general 3MF form), which the bridge does not report: beside the settings, in the
    phone's dock and once more on the result. The bridge's warnings `objects_set_down` and `objects_arranged`
    (`SLICING_LAYOUT_WARNINGS`) stand on the result and on the admin's card of what a requester sliced, before the way
    to the release. `colours_lost` names the colours from the bridge's `detail`.
  - **The 3D preview of a file** (`ModelPreview.tsx`, `ModelViewer.tsx`) opens a 3MF with the same reader, so that no
    file holds up the page: one plate at a time, the first at the start, with the slicing pages' plate picker as a
    strip below it (`ProjectPlates`, `strip`). It is drawn in the filament chosen for the request, without one in the
    project's own colours, and in amber where the file has none; cut-outs are see-through with the same legend
    (`lib/seeThrough.ts` draws them on both). The worker ends with the sheet. Size and volume are those of the plate
    shown, not the ones stored at the upload, which counted cut-outs as material in older versions; what a cut-out
    takes away is not known, so the volume says “at most” there. A project that is refused or sliced already, and a
    plate that is too large, say so in a calm line.
  - **A result per plate:** slicing plate 2 leaves the result and the job of plate 1 (`resultsByPlate`, `nextPlate`,
    `slicingToResume` in `lib/slicing.ts`; the request's card has a row per file and plate).
- **Intake for the bridge (`/api/bridge/*`; AP-27, AP-34, AP-47, AP-60):** the other direction of the bridge. The
  bridge starts plain HTTPS calls to the Worker and reports what happens on the machine; the requests follow.
  The contract both sides are built against is `docs/BRIDGE_APP_CHANNEL.md` in the umbrella repo (contract 1);
  `docs/API.md` has the same from the app's side. Here a *request* is a row of `jobs` and a *machine job* is a
  job of the bridge, known only by its id there. `routes/bridge.ts` → `services/bridge/` (`events.ts`,
  `bookings.ts`, `progress.ts`, `machine.ts`, `files.ts`); schemas in `shared/bridgeChannel.ts`, the fixed values
  and the rule in the zod-free `shared/bridgeRules.ts`. Read only, like `hello`: the model files of a 3D request,
  which the bridge fetches to slice (`GET /api/bridge/requests/:request_id/files` and `…/files/:file_id`;
  `services/bridge/files.ts`): one query by request and file together (a file of another request, a deleted one
  or one that is no model is a 404, as is a paper request), and the R2 body is passed on as a stream with
  `Content-Length` from R2 and `Cache-Control: private, no-store, no-transform` – no redirect, no signed URL.
  - **Access:** `app.use('/api/bridge/*', requireBridge, bodyLimit(64 KiB))`: a bridge token, or the personal
    token of an admin (the token a bridge had before bridge tokens existed keeps working); never a session. A
    bridge token reaches besides only the inventory calls the bridge makes, in two steps (`lib/bridgeScope.ts`):
    `bridgeTokenAllows` lists five calls (list, create and read an item, patch an item, patch its spool fields)
    and `requireAuth` refuses the rest; the middleware `bridgeInventoryScope` (on `/api/admin/inventory/items`
    and below, active for a bridge token only) then allows **filament only** – the list needs `type=filament`,
    a new item `item_type: filament` and, when it names a `category`, a filament category the inventory has
    (400 otherwise: the route would create a missing category, and the bridge creates none), a part or a tool is
    a 404 – and turns the general `PATCH` of an item into the key-only write: the body has to hold `attributes`
    as an object (400 without) and nothing else, and of those only the spool fields are written
    (`setSpoolFields`), because the bridge still links a spool by sending back all the attributes it read, which
    may be old by then. That call goes once the bridge links through `spool-fields`.
    `test/api/bridge/scope.test.ts` calls every route of the OpenAPI document with a bridge token and expects
    403 on all others, and lists by hand the routes that document leaves out (the downloads and the document
    itself).
  - **Exactly once:** every event and booking has a UUID made by the bridge (`id` in the body, or the header
    `Idempotency-Key` for a call with one item, as the bridge's outbox sends it). The first statement of an
    item's D1 batch is a plain `INSERT` by that id (`bridge_events`, `bridge_bookings`): a second one fails and
    takes its whole batch – a transaction – with it, so there is no half-done item another call could meet. A
    known id is answered from the stored row with `duplicate: true` and **always with 200**: it is looked up
    before the fields of its type are checked, and a body that fails the first check is still answered when every
    item of it is a repeat (the per-route hook in `routes/bridge.ts`, `repeatedEvents` / `repeatedBookings`). Ids
    are kept for good: nothing removes rows from the two tables (an entry can wait for weeks in the bridge), and
    a print adds only a few kilobytes. **The HTTP status says it all**, because the outbox reads nothing else: 200 = every item is
    done with (the results in the body are all final), 400 = it never fits (the bridge parks it), 5xx = the app
    failed on an item, nothing of it is stored, send again. So a service that fails throws; never answer 200 for
    something that should be retried, and never 4xx for something that could succeed later.
  - **Events** (`POST /api/bridge/events`, up to 5, applied in order): the body is checked in two steps – what
    every event has (`BridgeEventSchema`), then the fields of its type (`TypedBridgeEventSchema`); a type this
    app does not know is answered `unsupported` (a newer bridge must be able to talk to an older app), a known
    type that does not fit refuses the call before anything is applied. Only what cannot be understood is
    refused, because the bridge parks a refused entry for good: unknown fields are dropped, a job event never
    expires (an `expires_at` sent with one is ignored), an empty `data` may be `null`. **What a job event does to
    its request is one pure function, `decideRequest` (`shared/bridgeRules.ts`, unit-tested row by row):**
    `job_started` → `printing`; `job_completed` → `done` when `open_jobs` is 0, otherwise `printing`;
    `job_failed`, `job_cancelled` and `job_outcome` `bad` → the failed-job rule; `job_removed` completes or
    re-queues a `printing` request whose last open job is gone; `picked_up` and `rejected` never change. **Who
    says that a request is complete: the bridge, with `open_jobs`** (the other jobs of the request it still
    holds) – the app never counts jobs to decide that, since a job that has not started is invisible to it.
    **The failed-job rule is the constant `FAILED_JOB_POLICY`**, the one place to change it: `requeue` (back to
    `queued` at the front of the queue, with a line in the history in the owner's language from the API catalog
    `bridge.history`) or `keep` (only the line). Three things the function gets from the app's own record
    (`RequestContext`; one batch of three reads in `services/bridge/events.ts`: the request with `REQUEST_SQL`,
    its machine jobs with `PLATE_JOBS_SQL` and the jobs removed from the bridge's queue):
    - **`setByHandSince` – a person decides last.** An event whose `occurred_at` is older than the last status
      change a person made is stored as `ignored` with the reason `superseded`: no status, no line, no push
      (events that arrive late after an outage must not redo what somebody set by hand since). **How a person's
      change is told from an event's:** a status line of the history that an event wrote carries that event's id
      in `job_events.bridge_event_id` (`historyStatement`); every other status line – `adminUpdateJob`, the one
      place where a person changes a status – has `NULL` there. The author (`user_id`) would not do: it is also
      `NULL` once the person's account is deleted. **The two clocks:** `occurred_at` is the bridge's time, the
      person's line the app's. Every call of the bridge carries `X-Bridge-Time`, its clock when the attempt is
      sent; `bridgeClockOffset` (`services/bridge/common.ts`) turns it into the milliseconds to add to a time of
      the bridge (the app's clock at arrival minus the header; 0 without the header, with one that is no
      timestamp, and beyond 24 hours – that is logged once per running Worker). The one offset of the call is
      used wherever a time of the bridge meets the app's clock: the comparisons with a person's change – the
      event's time (`judged` in `applyJobEvent`) and the time a loss became known (`knownAt` in `partMissing`,
      from the inbox's uncapped `occurred_at` of the end or the outcome) –, how late an event arrived (`lateBy`),
      and how long a notice counts (`noticeTimeLeftMs`: the intake's `expired`, `freshNotices` and the push's
      TTL), so a bridge two hours behind still has its notices pushed. Stored times stay the bridge's own.
    - **`sawStart` – a job that never printed takes nothing back.** `job_failed` and `job_cancelled` run the
      failed-job rule only when the app got a `job_started` for that machine job (`bridge_jobs.started_at`); a
      failed upload or start, or a job cancelled in the bridge's queue, leaves a `done` or waiting request as it
      is, and a `printing` one while other jobs are open. The exception keeps a request from staying `printing`
      with nothing printing: such a job with `open_jobs` 0 on a `printing` request re-queues it with the line
      `not_started`.
    - **`plateMissing` – `done` is held back** (`hasMissingPart`, a pure function in `shared/bridgeRules.ts`).
      A machine job that printed and gave no good part (failed or cancelled after its start, or called `bad`)
      is lost, and each lost job needs a replacement of its own: a completed job of the same `filename` and
      `plate` that was **queued after the loss**. A job that was queued anyway – the second copy of a plate – is
      none. Which jobs were queued after a loss follows from two things the events carry: `open_jobs` of the
      event that ended the lost job (read from the inbox's `payload`, which is kept for good) and the job ids,
      which grow as jobs are queued – of the jobs that start, end without a start or are removed after the loss,
      the `open_jobs` lowest ids were queued before it. A removal counts at its time capped at its arrival
      (`min(occurred_at, received_at)`), like the times of `bridge_jobs`, so a bridge clock that is ahead does not
      move a removal past a loss. Lost jobs and replacements are matched one to one. While
      one is unmatched and the rule says `done`, the request goes back to `queued` with the line `plate_missing`
      (`keep`: it stays `printing`). The job that completes now counts as completed; a status a person set after
      the loss clears it (they decided). Known limit: a reprint from a newly sliced file with another name is
      not recognised – the request then waits for a person.
    - **`lateStart` – a start after the end is late.** The bridge never takes a job out of a final state (a
      print run again is a new job), so a `job_started` that happened before the end the app has of its job (both
      the bridge's times: the inbox's `occurred_at` of the end) – an entry an admin sent again after the job had
      ended – changes nothing: not the request, not `bridge_jobs`, not the progress (no `machineStatements`). It
      is `applied` with the status unchanged and writes the line `start_after_end`. A start after that end is a
      new print under the same id (a bridge that starts over with an empty database) and runs the rule as ever.

    The batch of an applied event: the inbox row, what the event says about the machine (`machineStatements`:
    the machine job in `bridge_jobs`, the end of its progress, and at a start the removal of the progress
    captured before it – another job's, or the end of an earlier run of the same job id, which would otherwise
    refuse every snapshot of the new print), the status with its times (only while the request still has the
    status the decision was made for, so an admin's change in the same moment wins; the inbox row is then set to
    “changed nothing”, so a repeat is told the same as the first call), the history line by nobody (`user_id`
    NULL, `bridge_event_id` the event), and a read of the status for the answer. A superseded event still writes
    the inbox row and the machine statements. A repeat is answered from the inbox row, with the `request` and
    `changed` of the first time. The status push goes out once per request and call, for the status the request
    has in the end (`notifyStatus` with `actor` `null`) – unless the event that set it arrived more than an hour
    after it happened (`lateBy` and `LATE_EVENT_MS` in `shared/pushEvents.ts`; the change carries `late`, and
    `notifyBridgeEvents` drops it): the backlog of an outbox after an outage is applied in full but rings no
    phone, and its history line says that it came late. The offset of the bridge's clock enters at one place, the
    route (`bridgeClockOffset` of `X-Bridge-Time`, “The two clocks” above); a notice after a late twin job event still
    reaches its owner (`ownerToldBefore` counts only a status push that went out). Notices (`print_finished`, `print_failed`, `print_paused`,
    `hms_error`) are stored and become pushes to the admins (“Pushes of the printer” above). The request's detail
    reads the stored `print_failed` of a failed machine job back as its `print_error` (`getMachine`, the newest
    one per request and machine job), shown in “On the printer” on the request's page (`MachineRecords.tsx`). The
    field is in the requester's API answer as well (`machine` is read by the owner and admins), while the UI shows
    it to admins only; a view for the requester is the owner's decision.
  - **Bookings** (`POST /api/bridge/bookings`, up to 10): only the bridge deducts filament. One batch per booking:
    the booking row (its status decided in SQL: `booked`, `unassigned` without a spool, `spool_missing`), the
    deduction with the arithmetic of `adjustQuantity` (never below 0, four decimals) and the gross weight in the
    same statement (`json_set`, when the spool still has the attributes the call read; otherwise the guarded
    second step of `adjustQuantity` follows), what was left, and the sums of the request's bookings into `jobs`
    (`filament_used_g`, `filament_cost_eur`, `filament_deducted`; after it the usage of that request can no longer
    be overwritten by hand).
    `test/api/bridge/bookings.test.ts` proves that a spool ends up exactly as after `adjust`. The price per kg
    and the cost are kept with the booking, so a later price change does not rewrite it.
  - **Usage in the inventory** (`services/inventory/usage.ts`, read only; `routes/inventory/usage.ts`): a spool's
    page shows its bookings (`GET …/items/{id}/usage`, newest first, at most 200, the sum over all) with request,
    file (from `bridge_jobs`, where the app heard the start), grams, how the print ended and the weight before and
    after, and says that weighings and corrections by hand are not in the list – the inventory keeps no history of
    quantity changes (a follow-up, not built here). Bookings without a spool (`unassigned`, `spool_missing`) are
    listed under `/filament-usage` (`GET …/bookings/open`), reached from a notice in the head of the item list
    that is there only while such bookings exist; the notice asks only their count (`GET …/bookings/open/count`,
    the partial index `bridge_bookings_open`), and a spool's list walks `bridge_bookings_spool_time` from the newest
    and stops at 200. Assigning one afterwards (`assignBooking` in
    `services/bridge/bookings.ts`, `POST …/bookings/{id}/assign`) is one batch with the rules of a booking that
    came with its spool: the row is claimed (`status` from `unassigned`/`spool_missing` to `booked`, the remaining
    weight after still `NULL`), the deduction runs only while that claim holds (`deductStatement` with its
    `claimed` guard), then the remaining weight and the request's sums follow. A second assignment, also one at the
    same moment, finds no row to claim and deducts nothing (409). The claim also needs the spool to exist as a
    filament item, so a spool deleted between the check and the batch leaves the booking open (400). A spool
    weighed after the print (`items.weighed_at`, set by `weigh` and by a gross weight typed into the form) holds
    the booking's grams already: the dialog says so and offers “Assign without deducting” (`deduct: false`: the
    booking gets its spool, `deducted` 0, the weight stays) or “Deduct anyway”. Migration 0013 records who assigned
    it and when, the spool the bridge had named and whether it was deducted (`assigned_by`, `assigned_at`,
    `original_spool_id`, `deducted`). `items.weighed_at` is in the inventory export and the backup (the `Item`
    schema carries it, `null` for never and for every part and tool), and the import reads it back, so after a
    restore the dialog still knows a spool was weighed after its print.
  - **The filament ran out during the print** (owner's variant B, 2026-12-22; migration 0018): a booking says which
    part of the print it covers (`span`) and that the filament ran out there (`runout`, with when, where, how long
    the print waited, the slot it went on from and the answer to “was the spool empty?”). `empty: true` empties the
    spool in the booking's own batch: its deduction takes all that is left, and what that was on top of the grams goes
    to `corrected_g` – not to `grams`, the cost or the request's sums, since the print did not take them.
    **It never takes more than what was left at the run-out.** Bookings since then only took off; a weight a person set
    is newer than the answer. So `items.quantity_set_at` keeps when that was last (created, a changed quantity or gross
    weight in a PATCH, `adjust`, `weigh`, the import; never a booking), and one at or after `runout_at` leaves the
    spool as it is – for a booking that arrives late (it takes its grams, as every booking does) and for an answer days
    later: `runout_weight_changed`, no question any more, and the request's page says so. The column is not in the API
    or the inventory export; an import sets it to its own time.
    Without an answer the booking is a normal one and the question stays open on the request's page
    (`machine.usage[].runout.left_g`, read from the item as it is now): `answerRunout`
    (`PUT …/bookings/{id}/runout`, admins) claims the row while `runout_empty` is `NULL` and corrects under that
    claim, so of two answers one counts (409). A spool with nothing left has no question. The question names its spool
    with the code (“War PLA Schwarz (F004) leer? Im Inventar stehen noch 44 g.”). The owner of a request who is no
    admin gets neither what is on the spool (`left_g`, `corrected_g`, `weight_changed`) nor its code nor who answered
    (`usageOf` in `services/bridge/machine.ts`). The columns are in the export and the backup like the others.
  - **Progress** (`PUT /api/bridge/requests/{id}/progress`): one row per request (`bridge_progress`), replaced by
    a conditional upsert: not by an older `captured_at`, and not by a running state after the end of the same
    machine job (a `job_started` of that job id clears the stored end, see “Events”). A `captured_at` more than
    30 s ahead of the app's clock counts as the arrival (`capturedTime`): a bridge clock that was ahead and is set
    right would otherwise have every later snapshot refused as older. Stale by `received_at`, the app's own clock
    (`isProgressStale`, 120 s; an end state never).
  - **Reading:** `GET /api/jobs/{id}` carries it, as `machine` (`JobDetailSchema`; `getMachine`, one batch), so
    the owner of the request and admins read it and nobody else; the lists do not. Two more routes serve the
    request's page (`shared/requestProgress.ts`, `services/bridge/live.ts`): `GET /api/jobs/{id}/progress`
    (owner or admin, else 404) is the one call an open page repeats – one statement (`LIVE_SQL`) that checks the
    access and reads the status, the snapshot with its age by the app's clock, the plate of the snapshot's
    machine job, the count of finished plates and `revision`, a mark made of the status, its time, the machine
    jobs (count, ended, with an outcome, last change) and the number of bookings; and
    `GET /api/admin/jobs/{id}/bridge-events` (admins) lists the inbox rows of the request with what each did.
  - **The request's page** (`pages/JobDetailPage.tsx`; AP-47):
    - **The progress card** (`components/RequestProgressCard.tsx`, for the owner and for admins). What stands
      there is decided in the DOM-free `client/lib/requestProgress.ts` (`progressView`): `preparing` – the state
      and no figure; `printing` – percent, time left, the expected end, layer, the plate and how many plates are
      finished; `paused` – percent and layer, but no time left and no end (the print waits at the printer);
      `stale` – no figure at all, only “no current values” with the time of the last report; the end of a plate
      (`finished`, `failed`, `cancelled`) only while the request is still `printing`. **The request's status
      decides first:** the running states, an end and “no signal” only while it is `printing`; a `queued` one
      shows at most `preparing` (a fresh snapshot of a print that starts before its `job_started` arrived); a
      `done` or closed one shows nothing, whatever a late snapshot says. **The bridge's clock is no fact here:**
      “as of” and the last report are the snapshot's `received_at`, the expected end is `received_at` plus
      `remaining_minutes`. Between the `job_started` of the next plate (which clears the end of the plate before)
      and its first snapshot the last card stays (`keptView`; not one with figures), and while the request
      prints the card never gets lower than its tallest state, so the page below does not move. **A snapshot is a fact for
      120 s after the app received it** (`BRIDGE_LIMITS.progress_stale_seconds`; the bridge sends every 30 s):
      its age is `age_seconds` of the answer plus the time since the page got that answer (`isFresh`), so a page
      that lost its connection turns to “no current values” by itself and never shows an old figure as the
      state of the print. The ticket's build plate stands at the percent while it is known (`TicketStub`,
      `percent`).
    - **In the lists** (`JobCard.tsx`, My jobs and the admin queue): the card of a printed 3D request that prints reads
      the same answer with the same hook, so it follows the same rules and shows nobody more than the request's page:
      the percent below the plate, beside the state the time left or what else the print does (“paused”,
      “preparing”). Without current values it looks as before. No other card asks; with one printer that is one call
      every 30 s per open list, shared with the request's page beside it.
    - **Staying current without hammering the Worker** (`api/requestQueries.ts`, `progressPollInterval`): the
      page asks `…/progress` every 30 s while its request prints and the page is visible, every 60 s while the
      printer is silent, and not at all for a request that waits (unless its print shows as starting), is done
      or closed – also after a late snapshot –, for paper, or in a hidden tab. Everything else – the request with `machine`, its history, the lists, the admin's reports – is loaded
      again only when `revision` changes. A request that waits costs nothing extra: the lists the page refreshes
      anyway (30 s) show a new status, and the page then loads the request again. **Cost of one open page while
      its request prints: 120 calls an hour, each two D1 queries (the session, `LIVE_SQL`) and about 7 rows
      read** (4 for a request with one machine job, 15 with three plates and three bookings, plus 3 for the
      session) – about 850 rows an hour, against 5 million a day and 100,000 requests a day on the free plan.
    - **For admins** (`components/MachineRecords.tsx`, section “On the printer”): the machine jobs of the
      request (plate, file, state, the bridge's failure reason in words – `machineFailureText`, the raw value only
      for a code the app does not know –, the outcome said at the plate, print time,
      the energy from the smart plug in kWh with its cost as the bridge computed it by its price per kWh – the app
      has no price of its own –, and the energy in total under several prints), the bookings (spool, grams, cost, and whether it came off a spool: `booked` or not; for a print
      whose spool changed or ran out also the part it covers, what “empty” corrected, and the open question with its
      two buttons – `client/lib/bookingRunout.ts`), and – in a
      disclosure – the bridge's reports with what each did (the status before → after, “no change”, or why it
      was ignored). Shown only when the printer reported something. In the history a status line the printer
      wrote names “Printer” as its author (`bridge_event_id`).
  - **Free plan:** a `db.batch()` counts as one of the 50 D1 queries of a call. An events call needs one read and
    one batch per event plus the push; the limits of a call (`BRIDGE_LIMITS`) keep it far below.
- **Camera for viewers (Cloudflare Realtime; camera contract 1, `docs/CAMERA_CHANNEL.md` in the umbrella repo):**
  people outside the VPN watch the printer's camera through Cloudflare Realtime (the SFU). The home server publishes
  the camera there once, on demand, and every viewer subscribes; the app holds the Realtime secret and decides who
  watches. Parts:
  - **`BridgeHub`** (`services/bridgeHub.ts`), one Durable Object (`idFromName('printer')`): the bridge's general
    control channel, whose first area is the camera (`GET /api/bridge/channel` in `routes/bridge.ts`, a WebSocket
    the bridge opens with its token, accepted with the
    Hibernation API; a newer connection closes an older one with 4001), its latest `printer.status` and
    `camera.state`, the publication (the publisher's Realtime session, behind an id of the app's own) and the
    viewers' leases (45 s, renewed by a heartbeat every 15 s; 8 per person, 32 in all). From the leases it tells the
    bridge which feeds to publish (`camera.start` with `1080p`/`720p`, `camera.stop`), with 60 s of linger per
    feed, and once more after every `hello`. One alarm, at the next lease expiry or linger end, expires leases
    (closing their tracks at the SFU) and stops feeds; nothing runs while nobody watches. Everything lives in its
    storage, so it can leave memory between calls. Messages of unknown types are ignored; the area `slicing` is the
    second (“Slicing for users” below).
  - **Realtime calls** (`services/camera/realtime.ts`): `sessions/new` with `tracks/new` for the publisher's
    offer and for a viewer's track (remote, by the quality's name), `renegotiate` with the viewer's answer,
    `tracks/close` with `force`. Ids and the secret are never logged; a failure is a 502 `unavailable`.
  - **Who may watch** (`services/camera/access.ts`, rule `ownRequestCameraOpen` in `src/shared/realtimeCamera.ts`),
    checked on every new viewer and every heartbeat: admins and `camera.always` everywhere; `camera.own` only for
    the scope of an own request while its job is under way by the hub's fresh status (90 s), or within 10 minutes
    of the request's last progress (`bridge_progress.received_at`) or job end (`bridge_jobs.ended_at`). A failed
    heartbeat closes the viewer's tracks and answers 403. API tokens never (`requireSession` on `/api/camera/*`).
  - **Routes** (`routes/camera.ts`): `PUT`/`DELETE /api/bridge/camera/publication` of the bridge;
    the viewers' `POST /api/camera/viewers`, `PUT …/{viewer_id}/answer`, `POST …/{viewer_id}/heartbeat`,
    `DELETE …/{viewer_id}`, and `GET /api/camera/status` (state, figures, filament colour, `own_request_id`,
    `live`; a person with `camera.own` only gets the figures just for an own running request).
  - **Client:** `client/lib/realtimeCamera.ts` (`startRealtimeCamera(video, { scope, quality, onState })`: the
    subscription with its states `connecting`, `waiting`, `live`, `denied`, `error`, heartbeats, retries with a
    growing pause, a new subscription on a new publication or 8 s without media; `denied` is final),
    `api/camera.ts` (typed calls) and `api/cameraQueries.ts` (`useCameraStatus`, every 15 s while visible). The
    pages that show it are the camera UI's own.
- **Slicing for users (`slicing.own`; `docs/SLICING_CHANNEL.md` in the umbrella repo, migrations 0016, 0017 and 0019):** a person
  slices their own waiting 3D request in the app; the bridge slices on the server and the result waits ON HOLD in
  its queue for an admin to print. Nothing of it releases or starts a print. Parts:
  - **The channel's area `slicing`** (`BridgeHub`): the bridge names `slicing` in `hello.features` (stored; without
    it the catalog counts as offline), sends `slicing.catalog` (the server's presets for the printer's nozzle, the
    plate type, whether a slicing can start; kept in the object's storage) and `slicing.state` per app slicing
    (written into D1 by `applyState`). At every `hello` the hub sends `slicing.sync` with the open ids; the bridge
    answers `unknown` for one it lost: still `requested`/`waiting` → the hub sends its `slicing.start` again,
    further on → failed `bridge_lost`. That start checks the person's right again (`maySliceNow`). RPC
    `slicingState()`, `sendSlicing(msg)` and `slicingCleanup()` for the routes.
  - **What nobody wants any more** (`slicing_cleanup`, no foreign key; `giveUp`): one row per slicing with a discard the
    bridge has not confirmed (`tell_bridge`) or a preview still in R2 (`delete_preview`), written in the transaction
    that closes the slicing – for a deleted request or person by a trigger on `request_slicings`, and by migration
    0017 for what the versions before it left. The hub works it off after the change and after every `hello`, at most
    100 discards at once; `slicing.discarded` confirms one and lets the next go (`confirmDiscard`). A `done` for a cancelled, discarded or
    deleted slicing gets a row as well, so no job stays at the bridge without a slicing. `running` holds the
    one-at-a-time limit until the bridge has ended a slicing given up while it ran.
  - **Data and rules** (`services/userSlicing.ts`, `src/shared/userSlicing.ts`): `request_slicings` (below). One
    under way per person (a partial unique index) and 20 a day for non-admins (`slicing_starts`, apart from the
    requests); one the bridge began more than 30 minutes ago (`begun_at`) or never answered ends as `timeout` when
    slicings are read, and the bridge is told to cancel it. A late `done` of one the app closed itself (`timeout`,
    `bridge_lost`) is taken. A new result of the same request, file and plate (`plate IS ?`: an STL has none) supersedes the one before (and
    the bridge replaces its job: `replaces_job_id`), and so does every slicing whose end names the result's job in
    `replaced_job_ids` (`markReplaced`: also an admin's, and one that was itself discarded meanwhile), so that no card
    offers a job that is gone. A person's slicing never takes the place of an admin's (`by_admin` of
    `slicing.start`): it ends `failed` with `sliced_by_admin`, which the client shows as no fault. Cancel and discard
    are for whoever started a slicing and for admins (`ownSlicing`); the request's owner only opens an admin's. The cost is grams × the spool's price per kg, else the
    material's typical price (an estimate). `discard` (routes/slicing.ts) marks results `discarded`: on
    `POST …/discard`, deleting the request or its file, rejecting it, or moving it to the paper printer; another
    filament on the request (compared by value, `afterRequestChange`) marks its current results and what is being
    sliced `outdated` (`spool_changed`). Taking `slicing.own` or the account away cancels (`afterUserChange`).
  - **The end** comes as the event `slicing_ended` (`services/bridge/events.ts`: its own check, recorded or
    ignored `slicing_not_found`, in the inbox like a notice), after the bridge uploaded the preview (`PUT
    /api/bridge/slicings/{id}/preview`, gzipped BLP, R2 `slicings/<id>.blp.gz`; the row is looked at again after the
    write, for a deletion that crossed it). Texts longer than the app keeps are cut, not refused. An admin's own slicing in the
    slicing view sends it too. Pushes (`services/slicingPush.ts`): `slicing_ended` to the person (to the admins for
    an admin's slicing) and `request_sliced` to the admins, both on by default.
  - **Routes** (`routes/slicing.ts`, session only): `GET /api/slicing/catalog`, `GET`/`POST
    /api/slicing/requests/{id}`, `GET /api/slicing/{id}`, `POST …/cancel`, `POST …/discard`, `GET …/preview`
    (`application/gzip`, unpacked in the client).
  - **Client:** `pages/UserSlicingPage.tsx` at `/job/:id/slice/:fileId` (the admin's stage, turn tools, profile
    picker, nozzle and layer preview; `components/slicing/FilamentPicker.tsx` with the workshop's spools or a
    material; `UserSlicingSheets.tsx` for the wait in the line and the check with the cost; shared helpers in
    `components/slicing/view.tsx`), `api/userSlicing.ts` (every 2 s while one is under way),
    `components/RequestSlicingCard.tsx` (the owner's card on the request page; the admin's “Sliced by the requester”
    with the way to the queue), “Slice” on the STL in `FileList`.
- **PWA and offline:** `vite-plugin-pwa` (`generateSW`, `registerType: 'prompt'`, active in the build only;
  `UpdatePrompt` shows new versions). The app shell is precached. `GET /api/jobs|admin/jobs` NetworkFirst
  (cache `api-data`); photos of jobs and spool photos CacheFirst (`api-images`, only `.webp/.jpg`, no STL).
  three.js is not precached (`globIgnores`) but cached when first opened. Inventory:
  `GET /api/admin/inventory/items|locations|categories|status` NetworkFirst (`api-inventory`), item photos
  CacheFirst (`api-inventory-images`), the zxing WASM at runtime (`zxing-wasm`). The chunks of the inventory
  section stay out of the precache, so that friends do not download them (plugin `inventory-chunks` in
  `vite.config.ts`, decided from the real chunk graph); admins get them through the runtime cache
  `inventory-code-v2`, warmed by `preloadInventory()` three seconds after the start. Writing needs the network:
  offline the write buttons are disabled (`useOnline`), and mutations fail at once instead of waiting. An admin
  can open the app without a connection: the last sign-in status of an admin is kept on the device and used when
  the server gives no answer at all (`client/lib/offlineAdmin.ts`; not a protection – it only opens what the
  service worker already holds). Signing out unsubscribes the device from push, forgets that status and clears
  every cache whose name starts with `api-`. Every rule of `runtimeCaching` checks `sameOrigin`: the bridge has
  paths under `/api/` too, and its answers must never land in a cache.
- **No zoom in the installed app:** pinch and double-tap zoom make the installed app feel like a web page, so they
  are off while it runs installed (display mode `standalone`, as in the manifest, or `navigator.standalone` on older
  iPhones); a browser tab keeps zoom for accessibility, and the system's own magnifier works everywhere. Three
  layers, because the platforms honour different ones: `client/lib/installedZoom.ts` (called first in `main.tsx`)
  adds `maximum-scale=1, user-scalable=no` to the viewport meta at runtime and follows changes of the display mode
  (Android; the content is decided by `client/lib/viewport.ts`, index.html itself stays zoomable), and cancels iOS's
  `gesturestart`/`gesturechange`, because iOS ignores `user-scalable=no`; `index.css` sets
  `touch-action: pan-x pan-y` on every element but form fields under `@media (display-mode: standalone)` – every
  element, because WebKit starts over with `auto` at each scroll container – which ends double-tap zoom on iOS and
  the tap delay with it. Utilities win over that rule, so the 3D preview keeps `touch-none` and its own pinch. The
  camera picture zooms only in its full screen (with `touch-none` there and its own pointer events; the camera
  section above), which every device has – the iPhone the frame's own. Fields keep 16 px text on touch screens
  (`.input`; smaller only with `pointer-fine:`), or iOS zooms into a focused field;
  `test/unit/client/field-text-size.test.ts` checks every field.
- **Service worker repair (`public/sw-repair.js`, imported before `precacheAndRoute`, like `push-sw.js`):** up to
  1.7.2 a missing file under `/assets/` got the SPA fallback, and a device updating while two versions were live
  could keep HTML as a script (only the background colour at start, no recovery). Besides the 404 above: (1) fresh
  cache names – the precache is `app-precache-v2-<scope>` (`cacheId: 'app'`, before `workbox-precache-v2-…`),
  the code caches are `inventory-code-v2` and `viewer-code-v2`; on `activate` the script deletes the old precache
  and `inventory-code`/`viewer-code` (`cleanupOutdatedCaches` stays; the `api-…` names are unchanged). (2) A new
  worker takes over by itself when no open page answers: on `install` it sends `{ type: 'APP_ALIVE_PING' }` with
  a `MessagePort` to every window (`includeUncontrolled`) and waits up to 5 s; a page answers
  `{ type: 'APP_ALIVE_PONG' }` only once `main.tsx` has rendered (`client/lib/swAlive.ts`; the type names live in
  both files, keep them in step). With an active worker to replace, at least one window and no answer it calls
  `skipWaiting()`; on `activate` it calls `clients.claim()` and reloads every window (`client.navigate(client.url)`,
  not awaited: the reloaded pages wait for the activation). The decision survives a stop of the worker between
  `install` and `activate` as a marker in the cache `sw-repair` (every install writes or deletes it, `activate`
  reads and deletes it). A healthy page answers and keeps the prompt (`UpdatePrompt`, `SKIP_WAITING`). Pages of
  versions before the repair never answer: with that release every open window is reloaded once; so is a page
  frozen in the background.
- **Start watchdog (`src/client/startWatchdog.ts`, to-do `app-start-watchdog`):** the repair above heals a page
  that cannot start only with the next release; the watchdog does it at once. It is a classic inline script in
  `index.html`, before the entry module: `scripts/start-watchdog.ts` strips the types, removes `export`, minifies
  it (Vite's `transformWithOxc` and `minify`) and calls `startWatchdog(window, texts)`; the plugin `app-config`
  puts it at the marker `<!-- start-watchdog -->` in the build only (the dev server removes the marker: no service
  worker there, and an error while editing belongs to Vite's overlay). Inline, because a separate file could be
  the very thing a broken cache holds wrongly; the page has no Content-Security-Policy that would forbid it (if one
  comes, it needs the script's hash). So the file imports nothing at runtime. The signal is the app's own:
  `main.tsx` dispatches `app:started` on `window` after the first render (next to `markRendered()`), and
  `app:start-failed` when `i18n.init()` rejects (a catalog chunk did not load). A failed start (`decideStart`, a
  pure function) is: an `error` event at a `<script>` or `<link rel="modulepreload">` of this origin (seen in the
  capture phase on `window`; HTML under a script's name fails the MIME check this way) or `app:start-failed` – at
  once; an uncaught error of a script of this origin, when the app has still not started 4 s after `load`
  (unhandled rejections do not count: they name no script, and an extension's looks the same); or, only for a page
  a service worker controls (its code comes from the cache), 20 s of uninterrupted visibility without a start.
  Without a service worker a slow network may take as long as it takes, and hidden time never counts, nor does a
  sleep of the device (a timer that fires more than 2 s late starts the visible time anew). Then, once per 10
  minutes per tab (`start-watchdog-repaired-at` in `sessionStorage`; a start does not remove it, it expires), it
  unregisters the service worker, deletes every cache of the origin and reloads. A page that started can still
  fail at a lazy chunk (a route's page served as HTML): the routes' error page (`components/RouteErrorPage.tsx`,
  `lib/startRepair.ts`) calls `window.__repairApp()`, which the watchdog leaves on `window` – the same repair
  under the same guard, so a page that starts and fails at its chunk again repairs at most once in 10 minutes.
  A dropped request on a weak signal fails with the same message, and a repair would throw away the caches, the
  only copy of the app on a bad connection; so the page repairs by itself only on proof of a broken cache, from
  the chunk's URL in the message: Cache Storage holds something that is not JavaScript under it (a lookup slower
  than 4 s is no proof). Nothing else is: a dropped request may recover a moment later, and the browser's HTTP
  cache is not what a repair clears; without proof the page shows its button, which reloads the start page and so
  fetches the chunk again. Safari names no URL: the button repairs. A give-up
  message before a slow start does not block this repair later. The 3D preview has its own error boundary
  (`ViewerBoundary` in `components/ModelPreview.tsx`): a viewer whose chunk did not load shows a line in the sheet
  and the next preview tries a fresh import, instead of taking the route down. A push subscription goes with the worker: if it had one, the
  watchdog copies `push-owner` (the id of the person it belongs to, kept by `lib/push.ts`) into `push-restore`, and
  `syncPush` subscribes the device again on the next start of that person with the permission granted before
  (never asking; the note goes only after a successful subscribe, a refusal stays quiet). After such a repair, offline (the caches would be the only copy of the app) or without
  `sessionStorage` (no guard against a loop) it shows instead a plain message with a Reload button, in the
  language last chosen on the device (`language` in `localStorage`, else `<html lang>`); its texts are
  `startFailed…` in `INSTALL_TEXTS` (`src/shared/i18n/appNames.ts`), because the catalogs may be what failed, and
  its colours are the design tokens written out, because the stylesheet may have failed too; its Reload button
  takes the focus. A start after the message removes it. Tests: `test/unit/startWatchdog.test.ts` (the decision,
  the runtime against a fake window, and the built inline script in a VM), `test/unit/client/startRepair.test.ts`,
  `test/component/route-error-page.test.tsx` (the repair of a lazy chunk), `test/component/model-viewer-boundary.test.tsx`, `test/component/push-restore.test.tsx`
  (push after a repair).

## Folder structure

```
README.md               Overview for GitHub (screenshots, features, run locally, configure, AI note, licence)
LICENSE                 MIT
app.config.ts           Settings of the instance: language, names, accent colour (README “Configure”); own
                        values in app.config.local.json (ignored)
.github/                workflows/ci.yml (format:check, typecheck, test, build with Node 24 and LTS on pushes
                        to main and on PRs), workflows/release.yml (tag v* → deploy + GitHub release),
                        dependabot.yml, CODEOWNERS (everything goes to the maintainer)
.vscode/settings.json   Only the grouping of the configuration files in the explorer (file nesting)
wrangler.jsonc          Worker, D1, R2, assets and cron configuration
worker-configuration.d.ts  Generated by `npm run cf-typegen`
vite.config.ts          React, Tailwind, PWA, Cloudflare plugin, the plugins `app-config` and
                        `inventory-chunks`
vitest.config.ts        Projects `unit` (Node), `component` (happy-dom) and `api` (workerd through @cloudflare/vitest-plugin)
pwa-assets.config.ts    Configuration of the icon generation (background in the accent colour)
migrations/             D1 migrations 0001_init, 0002_activity_push_tokens_filament, 0003_api_queue,
                        0004_language, 0005_inventory … 0010_bridge_inbox, 0011_category_slicer_preset,
                        0012_push_preferences, 0013_booking_assignment … 0019_slicing_plates (never
                        change them afterwards)
db/seed.sql             Sample data for local use and the tests: 4 users, 8 jobs, 7 history entries,
                        3 locations, 8 items, fixed IDs (PINs in the head of the file); job 1 uses spool 7. In English; it also
                        translates the starter categories of migration 0005 (names, field labels, unit `pcs`)
.dev.vars.example       Local variables – copy to .dev.vars
scripts/                db-reset.mjs, create-user.ts, app-config.ts + load-app-config.ts (settings),
                        accent.ts (accent palette, build only), icons.ts, icon-files.ts (names of the
                        icons with their revision), start-watchdog.ts (the inline start watchdog, build only)
docs/                   DEPLOY.md (Cloudflare, phone, updates, coming from two apps), API.md, AGENT.md
                        (instructions to hand to AI agents with an API token; keep it up to date when the
                        API changes), screenshots/ (README images, phone 390 × 844 at double resolution,
                        English UI, sample data)
public/                 icon.svg, PWA icons (`npm run pwa-assets`), push-sw.js (push in the service worker),
                        sw-repair.js (old caches, taking over when no page answers)
src/shared/             schemas.ts, jobs.ts, permissions.ts, filaments.ts, format.ts, bridge.ts (what the
                        client reads of the bridge's API), printer.ts (fixed values of the printer snapshot,
                        without zod), bridgeChannel.ts (what the bridge sends to /api/bridge/* and the
                        `machine` part of a job), bridgeSlicing.ts (what the client reads of the bridge's
                        slicing, AP-60/61), slicing.ts (its fixed values and the layer preview's format BLP v1,
                        without zod), example-projects.ts (3MF projects for the tests, the same file as in the
                        bridge), bridgeRules.ts (its fixed values and what a machine job
                        does to its request, without zod), bridgeRecords.ts (the bridge's records in the
                        export and their import), requestProgress.ts (what the page of a request reads
                        besides the request), pushEvents.ts (the kinds of push, their switches and
                        defaults), i18n/ (core, appNames, instance,
                        api/ – the catalog of the Worker), inventory/ (schemas, categories, filament, stock,
                        price, spools, images, limits, format)
src/worker/             index.ts, env.ts, lib/ (auth, session, pin, errors, openapi, webpush, background,
                        language, assets, bridgeScope = what a bridge token may call),
                        routes/ (auth, jobs, files, admin, push, tokens, filaments, bridge = the intake for
                        the printer bridge, inventory/: items,
                        images, locations, categories, usage = the bridge's bookings of a spool, transfer =
                        import + status, read = /api/inventory/),
                        services/ (users, sessions, loginAttempts, jobs, events, files, push,
                        pushPreferences, machinePush (the printer's pushes), apiTokens,
                        maintenance, common, bridge/: events, bookings, progress, machine, common,
                        records = export and restore of the bridge's records, live = the live state of a
                        request and the bridge's reports about it,
                        inventory/: items, locations, categories, common, export,
                        import, spools, status, usage)
src/client/             main.tsx, App.tsx (routes), startWatchdog.ts (inlined into index.html), index.css
                        (Tailwind component classes), api/ (client,
                        queries, bridge + bridgeQueries (the bridge, admins), slicing + slicingQueries (the
                        bridge's slicing, admins), inventory/: client, queries, useQuantityActions), i18n/ (store, index, en,
                        de), lib/ (DOM-free logic: jobs, jobForm, filament, model, access, pinRules,
                        offlineAdmin, swAlive, startRepair (the watchdog's repair of a lazy chunk), viewport (the zoom lock of the installed app),
                        requestProgress (the live progress of a request: states,
                        freshness, polling), bridge (settings of the bridge), printer (texts and polling of the
                        printer view), printerCamera (the camera's connection), slots (the spools in the AMS
                        slots), runoutNow (the filament ran out during the print), bookingRunout (the same in the
                        bookings), plug (the smart plug), powerOffAfter (a job's off after the print),
                        bridgeMemory (what the device saw last of the bridge: camera, plug),
                        blp (the reader of the layer preview, BLP v1: checks, walks and packs it),
                        bed3d + blpScene (lazy, three.js: the plate, the camera and the layer preview's objects),
                        slicing (the slicing view's logic: profile facets, spools, the turn, states) + slicingFaces
                        (the flat faces of a model), project/ (the reader of 3MF projects, in a worker) +
                        projectColours (a filament for every colour),
                        hold (hold to act), inventory/: search, itemForm,
                        categoryForm, categoryName, attributes, locations, scan, labels, labelContent,
                        routes, importPreview, photo, slotBadges + useSpoolSlots (the slot of a spool),
                        usage (the texts of a booking, the spools to offer),
                        useInventoryAccess; plus format,
                        three (lazy), push, image, theme, installedZoom, toast, online, cn), components/
                        (inventory/ for the section, printer/ for the printer view and its camera, slicing/
                        for the slicing view: stage (lazy), turn tools, pickers, sheets, LayerPreview (lazy) and its
                        controls), pages/ (SlicingPage, lazy;
                        inventory/), vendor/
                        (third-party files, unchanged, each with a NOTICE: go2rtc/video-rtc.js)
test/unit/              Unit tests for src/shared/ (also i18n-core), pin/session, scripts/accent.ts +
                        app-config.ts and (in client/) the DOM-free client logic (catalogs from messages.ts)
test/unit/inventory/    Unit tests of src/shared/inventory/, fixtures.ts (starter categories, sample items)
test/unit/client/inventory/  DOM-free logic of the inventory; setup.ts loads the German catalog, because its
                        test data is German
test/component/         Component tests of the printer view (happy-dom, @testing-library/react; own tsconfig with the
                        DOM): printer controls, extended control, plug card, camera view, upload sheet, AMS card,
                        the slicing view's sheets and layer preview controls.
                        harness.tsx: providers, fixtures; the bridge's calls are replaced (`vi.spyOn(bridgeApi, …)`), found by role and text
test/api/               API tests; setup.ts resets the database to the seed before every test. inventory/:
                        the inventory API (helpers.ts signs in as the seed admin), access, import, schema,
                        spools. bridge/: the intake for the bridge (helpers.ts calls as the bridge does):
                        events, bookings, progress, scope (the bridge token on every route)
test/fixtures/          inventory-migrations/: the nine migrations of the former inventory app, the reference
                        of schema.test.ts
```

## Data model (D1)

- `users(id, name UNIQUE NOCASE, pin_hash, role 'admin'|'user', active, language 'en'|'de'|NULL, created_at,
  updated_at, last_login_at)` – `language` NULL = default language of the instance.
- `user_permissions(user_id → users CASCADE, permission 'jobs.3d'|'jobs.paper'|'queue.position'|'camera.own'|
  'camera.always'|'slicing.own'|'inventory.part'|'inventory.filament'|'inventory.tool'|'api_tokens',
  PK (user_id, permission))` – permissions beyond the role; admins need no rows.
- `sessions(token_hash PK, user_id → users, created_at, renewed_at, expires_at)`
- `login_attempts(key PK, failures, window_start)` – keys `name:`, `day:`, `ip:` (address or IPv6 /64) and `*`.
- `jobs(id, user_id → users, printer '3d'|'paper', status, title, description, links JSON, quantity, material,
  color, color_hex, spool_id, filament_used_g, filament_cost_eur, filament_deducted, paper_size,
  color_mode 'bw'|'color', duplex, needed_by, queue_pos, via_api, created_at, updated_at, status_changed_at,
  started_at, finished_at)`. The service sets the fields of the other printer to NULL. `spool_id` = `items.id`
  (no foreign key). `material`/`color` are free text; the app shows the codes `undecided`/`any` (material) and
  `any` (colour) translated (migration 0004 converted the old German texts).
- `job_files(id, job_id → jobs, kind 'model'|'image'|'document', r2_key UNIQUE, filename, content_type, size,
  volume_cm3, size_x_mm, size_y_mm, size_z_mm, deleted_at, created_at)` – `deleted_at` = file deleted from R2.
- `job_events(id, job_id → jobs CASCADE, user_id → users SET NULL, kind 'comment'|'status', status, body,
  created_at, bridge_event_id)` – `bridge_event_id` is the id of the bridge's event that wrote the line, `NULL`
  for a line a person wrote; `job_reads(job_id, user_id, last_event_id)`.
- `push_subscriptions(id, user_id, endpoint UNIQUE, p256dh, auth, created_at, last_success_at)`,
  `push_preferences(user_id → users CASCADE, event, enabled 0|1, updated_at; PK user_id + event)` – only the
  switches a person set (migration 0012; the defaults are in `src/shared/pushEvents.ts`),
  `api_tokens(id, user_id, name, token_hash UNIQUE, prefix, created_at, last_used_at, kind 'personal'|'bridge')`,
  `app_settings(key, value)` (VAPID keys).
- The bridge's intake (migration 0010; “request” = `jobs.id`, “job” = the bridge's machine job):
  `bridge_events(id PK = the bridge's UUID, type, request_id, job_id, occurred_at, received_at,
  result 'applied'|'recorded'|'ignored', reason, status_before, status_after, payload JSON)` – the inbox, without
  a foreign key, so an id outlives its request; `bridge_jobs(request_id → jobs CASCADE, job_id, filename, plate,
  state 'printing'|'completed'|'failed'|'cancelled', failure_reason, outcome 'good'|'bad', outcome_at, started_at
  (`NULL`: the app never saw it start), ended_at, print_seconds, energy_wh, energy_cost_eur, energy_eur_per_kwh,
  updated_at, PK (request_id, job_id))` – a copy for display and for the rule's memory of failed plates, the
  bridge owns its jobs; `bridge_bookings(id PK, job_id, request_id, spool_id, grams,
  status 'booked'|'unassigned'|'spool_missing', cause, share, spool_name, material, color_hex, price_per_kg,
  cost_eur, spool_remaining_before, spool_remaining_after, filament_index, ams_id, tray_id, occurred_at,
  received_at, assigned_by → users SET NULL, assigned_at, original_spool_id, deducted (migration 0013: a booking an
  admin assigned to a spool afterwards; `deducted` 0 when it was recorded without deducting), from_percent, to_percent, from_layer, to_layer, runout_at,
  runout_percent, runout_layer, runout_waited_seconds, runout_next_ams_id, runout_next_tray_id, runout_empty,
  runout_weight_changed, corrected_g, answered_by → users SET NULL, answered_at (migration 0018: the part of the
  print, and its run-out))` –
  without foreign keys to requests and spools, a booking stays when its
  request or spool goes;
  `bridge_progress(request_id PK → jobs CASCADE, job_id, state, percent, layer, total_layers, remaining_minutes,
  expected_end_at, captured_at, received_at)`. The first three are in the export and the backup, the progress is
  not (“Retention and backups”).
- Slicing for users (migration 0016): `request_slicings(id PK = UUID, request_id → jobs CASCADE, file_id, user_id,
  status 'requested'|'waiting'|'fetching'|'slicing'|'importing'|'done'|'failed'|'cancelled'|'discarded',
  status_since, created_at, ended_at, position, fetched_bytes, total_bytes, params_json, result_json, error_json,
  warnings_json, bridge_slicing_id, job_id, cost_eur, preview_key, superseded, outdated, begun_at)`; a partial unique
  index allows one open per person. Migration 0017: `slicing_cleanup(slicing_id PK, user_id, running, tell_bridge,
  delete_preview, created_at)` and `slicing_starts(slicing_id PK, user_id, created_at)`, both without foreign keys.
  Migration 0019: `plate` (NULL for an STL); the filaments asked for are in `params_json`, those used with their
  purged grams and the number of changes in `result_json`. Not in the export or the backup (the bridge's jobs are the bridge's).
- Inventory: `locations(id, name, parent_id → locations RESTRICT, notes, created_at)` – a tree, shelf › box ›
  compartment; `categories(id, name UNIQUE NOCASE, item_type, unit, estimate, fields JSON, summary JSON,
  created_at, updated_at, slicer_preset)` (`slicer_preset` since migration 0011, filament categories only); `items(id, item_type 'part'|'filament', name, category, location_id → locations
  RESTRICT, quantity REAL, min_quantity, unit, image_key, notes, attributes JSON, created_at, updated_at,
  stock_level, price, weighed_at, quantity_set_at)` (`weighed_at` since migration 0013: the last weighing;
  `quantity_set_at` since 0018: when a person last set the quantity, no booking), with partial unique indexes on `json_extract(attributes, '$.nfc_uid')` and
  `'$.bambu_tray_uuid'` (migration 0008). Column order as in the reference migrations
  (`test/fixtures/inventory-migrations/`). A location can only be deleted when it has neither sub-locations nor
  items.
- Statuses: `queued` (waiting) → `printing` → `done` (ready for pickup) → `picked_up`, or `rejected` (the reason
  is the text of the status change in the history).
- Permissions: owners change content and files and withdraw a job only while it is `queued`; after that the job
  stays in the archive for good. Owners and admins write messages in every status. Admins may do everything
  (including deleting for good). Jobs and files of others are 404 for non-admins.
- IDs `INTEGER PRIMARY KEY AUTOINCREMENT`, timestamps ISO-8601 UTC as TEXT (`2026-12-11T14:03:00Z`), `needed_by`
  as `YYYY-MM-DD`. IDs of the inventory are never reused: printed QR labels and `jobs.spool_id` point to them.
- **Inventory codes** (the owner's decision of 2026-12-19, migration 0014): every item and location also has a
  `code`, the number people read, search and print: `T001` for parts and tools, `F001` for filament, `O001` for
  locations; after 999 a fourth digit follows (`T1000`). The id stays the key of URLs and QR codes (also of the
  short code `BW:I<id>`), so printed labels keep working. The database hands codes out: `code_counters` (the next
  number per letter, it only grows) and triggers on `items`/`locations` give every new row its code (the app, the
  API with tokens, the seed), an item that changes between filament and part/tool a new one of its new kind, and
  a row inserted with a code lifts the counter above it. A code is never handed out twice. The migration numbered
  the existing rows once: parts and tools by category, name (case-insensitive) and id, filament the same on its
  own, locations in the order of the location list. The import keeps a code that fits the row's kind and is unique
  in the file, and gives the others the next free numbers in the same order (above the database's and the file's
  counters); the export and the backup carry `code` and `code_counters`. Helpers: `src/shared/inventory/codes.ts`.
  Search (server and client) finds a code with or without leading zeros and in any case (`t42` → `T042`); the
  scanner's manual entry takes a code. The app shows the code without “#” (the letter says what it is): item card,
  item and location page, location tree, labels; always in JetBrains Mono (`.code-text`), whose zero carries a mark,
  so that `O001` never reads as `0001`.

## API (short reference, details in docs/API.md and `GET /api/openapi.json`)

- JSON in snake_case, for the inventory identical to the database columns. Errors:
  `{ "error": { "code", "message", "details"? } }`; services throw `AppError`, `app.onError` formats; `message`
  in the language of `Accept-Language`, otherwise the default language. A body without
  `Content-Type: application/json` → 415.
- Lists: `{ "jobs": [...], "queues": { "3d": { waiting, printing }, "paper": {...} } }`, `{ "users": [...] }`,
  `{ "items": [...] }`, `{ "locations": [...] }`, `{ "categories": [...] }`.
- Inventory: `attributes` is an object in the API, not a string; `PATCH` replaces `attributes` as a whole, except
  the spool fields and the gross weight of filament (left out: kept; `null`: a spool field removed, the gross
  weight derived again from quantity and empty weight). Items
  also carry `location_path` and `is_low`. Set `stock_level` with `PATCH`; back to counting with
  `PATCH { "stock_level": null, "quantity": … }`.

```
POST   /api/auth/login { name, pin }    POST /api/auth/logout    GET /api/auth/me    POST /api/auth/pin
PATCH  /api/auth/me { language: 'en'|'de'|null }   (session only)
GET    /api/jobs                        POST /api/jobs            GET/PATCH/DELETE /api/jobs/:id   (GET: with `machine`)
PUT    /api/jobs/:id/files?kind=&name=  DELETE /api/jobs/:id/files/:fileId    GET /api/files/:fileId/:name
GET    /api/jobs/:id/events             POST /api/jobs/:id/comments { body }   DELETE /api/jobs/:id/comments/:eventId
GET    /api/jobs/:id/progress           (the live state of a job: status, snapshot, revision)
POST   /api/jobs/:id/read { last_event_id }        GET /api/filaments   GET /api/filaments/:id/image/:name
GET    /api/push/key   POST/DELETE /api/push/subscriptions   POST /api/push/test
GET    /api/push/preferences   PATCH /api/push/preferences { request_done: false, … }   (own switches)
GET    /api/tokens     POST /api/tokens { name, kind?: personal|bridge }   DELETE /api/tokens/:id   (session only)
GET    /api/admin/jobs?status=&printer=&user_id=
GET    /api/admin/jobs/:id/bridge-events   (what the printer bridge reported for a job)
PATCH  /api/admin/jobs/:id { status?, comment?, filament?: { spool_id, grams, deduct? (deprecated, ignored) } }
POST   /api/admin/jobs/:id/move { direction: top|up|down|bottom }   DELETE /api/admin/jobs/:id/files
GET    /api/admin/users   POST /api/admin/users   PATCH/DELETE /api/admin/users/:id   (permissions: [...])
GET    /api/admin/storage   POST /api/admin/storage/purge   GET /api/admin/export
GET    /api/admin/backups   POST /api/admin/backups   GET /api/admin/backups/:name
POST   /api/admin/bridge-records/import                    (body: an export or backup; its part `bridge`)

The printer bridge (a bridge token, or the API token of an admin; never a session):
GET    /api/bridge/hello                                    contract, limits, kind of the token
POST   /api/bridge/events { events: [1–5] }                 a request follows its machine jobs; notices
POST   /api/bridge/bookings { bookings: [1–10] }            filament per spool, taken off exactly once
PUT    /api/bridge/requests/:request_id/progress            the latest progress snapshot of a request
GET    /api/bridge/channel                                  the bridge's control channel (WebSocket; camera first)
PUT/DELETE /api/bridge/camera/publication                   the camera's publication at Cloudflare Realtime

The camera for viewers (session only; admins, camera.always, camera.own for an own printing request):
POST   /api/camera/viewers { scope, quality, viewer_id? }   a lease, and the SFU's offer (or `waiting`)
PUT    /api/camera/viewers/:viewer_id/answer { sdp }        POST …/:viewer_id/heartbeat   DELETE …/:viewer_id
GET    /api/camera/status                                   state, figures, own_request_id, live

Slicing for users (session only; slicing.own, the owner's waiting 3D request; admins):
GET    /api/slicing/catalog                                 the server's presets, nozzle, plate, left_today
GET/POST /api/slicing/requests/:id { file_id, plate?, profile_id, filament | filaments, rotate?, orient? }   list / start (202)
GET    /api/slicing/:slicing_id     POST …/cancel   POST …/discard   GET …/preview (gzipped BLP)
PUT    /api/bridge/slicings/:slicing_id/preview             the bridge's upload before `slicing_ended`

Inventory, reading (admins and people with inventory.part / inventory.filament, only those kinds):
GET    /api/inventory/items?q=&type=&category=&location_id=&low=1&limit=&offset=    GET /api/inventory/items/:id
GET    /api/inventory/categories                                     GET /api/inventory/images/:key

Inventory, admins only:
GET    /api/admin/inventory/items?q=&type=&category=&location_id=&low=1&limit=&offset=    POST …/items
GET    /api/admin/inventory/items/lookup?nfc_uid=|bambu_tray_uuid=   the spool of a tag (404 when none)
GET/PATCH/DELETE /api/admin/inventory/items/:id
PATCH  /api/admin/inventory/items/:id/spool-fields { nfc_uid?, bambu_tray_uuid?, tray_info_idx?, if_current? }   only these keys; if_current = only if still as read (409 precondition_failed)
POST   /api/admin/inventory/items/:id/adjust { delta }     atomic, never < 0
POST   /api/admin/inventory/items/:id/weigh { bruttogewicht_g }             sets the net weight left
GET    /api/admin/inventory/items/:id/usage                what prints took from a spool (the bridge's bookings)
GET    /api/admin/inventory/bookings/open                  bookings that deducted nothing (no spool, a gone one)
GET    /api/admin/inventory/bookings/open/count            how many there are (the notice)
POST   /api/admin/inventory/bookings/:id/assign { spool_id, deduct? }  deducts it from that spool, once
PUT    /api/admin/inventory/bookings/:id/runout { empty }  "was the spool empty?" after a run-out, once
PUT/DELETE /api/admin/inventory/items/:id/image            GET /api/admin/inventory/images/:key
GET/POST /api/admin/inventory/locations                    GET/PATCH/DELETE /api/admin/inventory/locations/:id
GET/POST /api/admin/inventory/categories                   PATCH/DELETE /api/admin/inventory/categories/:id
POST   /api/admin/inventory/import?replace=true            (body: an export or backup)
GET    /api/admin/inventory/status                         row counts, ID counters, public_base_url
```

## Conventions

- TypeScript strict, no `any`. The zod schemas in `src/shared/schemas.ts` and `src/shared/inventory/schemas.ts`
  are the single source for validation, types and OpenAPI. The client imports **types only** from them
  (`import type`), so that zod does not end up in the bundle; constants the client needs belong in
  `src/shared/jobs.ts` (or, for the inventory, in a file without zod such as `inventory/limits.ts`).
- Identifiers, file names, database columns: English.
- **Docs, comments, test names, log messages and commit messages: English.** German only in `de.ts` of the
  catalogs and in data.
- **UI texts only through the catalogs** (`src/client/i18n/en.ts` + `de.ts`, messages of the Worker in
  `src/shared/i18n/api/`), never fixed in the code; new keys always in both languages, first in `en.ts`, then in
  `de.ts`. German in the informal “du” form. Stored values with a fixed meaning are language-neutral codes, not
  texts.
- Never write the names of the app into the code; use `appName()`/`queueTitle()`/`inventoryTitle()` (page title:
  `` `${t.more.title} · ${appName()}` ``).
- Dates in the UI as DD-MM-YYYY in both languages (“20-12-2026”, with the weekday “Sun, 20-12-2026” or
  “So., 20-12-2026”, with the time “20-12-2026, 15:03”) – in the client only through `client/lib/format.ts`,
  elsewhere through `shared/format.ts` with the language, never `toLocaleDateString`. API and database stay with
  ISO (`YYYY-MM-DD`).
- Numbers in the UI in the format of the language (`1.75 mm` / `1,75 mm`). Input fields accept comma and point
  (`parseNumber`).
- SQL only in `src/worker/services/`, always with `.bind()`, never by string concatenation.
- Schema changes only as a new file in `migrations/`. Never change a migration that has been applied.
- The service sets `updated_at` on every change.
- Change quantities of the inventory through `adjust`/`weigh` instead of `PATCH quantity`, so that the
  calculation and the atomic update apply.
- UI mobile-first: base styles for the phone, `lg:` for the desktop. Touch targets ≥ 44 px (small buttons 36 px
  with a mouse), cards instead of tables. No `window.confirm/alert` but `BottomSheet` and `ConfirmDialog`.
  `BottomSheet` renders through a portal below `<body>` and stops `submit` – otherwise the form of a sheet sits
  inside the form of the page, and the browser submits it natively (the page reloads, nothing is saved). Focus in
  a dialog through `data-autofocus` (React does not write `autoFocus` into the DOM). Esc goes through `onClose`
  like the close button and the backdrop, so a sheet whose page refuses to close (a request on the way) stays
  open; one the browser closes by itself anyway (Esc again without a click) is opened again.
- **Design “Konsole” in OrcaSlicer's look** (`docs/DESIGN.md` in the umbrella repo `bruno`: colours, type,
  texts, building blocks, screens). Two faces from npm, imported in `main.tsx`: Inter
  (`@fontsource-variable/inter`, `font-sans`) for every text and control, JetBrains Mono
  (`@fontsource-variable/jetbrains-mono`, `font-mono`) only for figures, codes and the states; the service worker
  precaches the Latin subsets of both. Flat surfaces with hairlines and Orca's radii by role: `rounded-control`
  (4 px: buttons, chips, badges), `rounded-field` (6 px: inputs, tiles), `rounded-card` (8 px: cards, the camera),
  `rounded-sheet` (12 px); the Tailwind scale `rounded-lg` … `rounded-3xl` is mapped onto the same steps. No
  shadows except `shadow-pop` for sheets, dropdowns and toasts; at most one `btn-primary` per screen.
- Colours through the tokens of `index.css`, which follow the mode by themselves: `bg-ground` (page),
  `bg-surface` (cards), `bg-raised` (hover rows), `bg-sunk` (inset values, tracks of segmented controls),
  `border-line`/`line-strong`, `border-field` (inputs), `text-ink`/`ink-2`/`muted`, `ok`/`warn`/`bad` (each with
  `-soft`), `bg-btn` (secondary buttons), `bg-track` (progress and toggle tracks), `rail` for the dark navigation
  (`rail-ok`/`rail-bad`/`rail-warn`/`rail-accent` on it, `rail-mark` for the current entry), and the accent as
  `bg-accent` (fills, white text on it), `text-accent-ink` (as text), `bg-accent-soft` and `mark` (progress fill,
  focus ring, selected borders and rings, toggles, tab underlines: only where 3:1 suffices). The accent comes from
  `app.config.ts` (`--accent-50` … `950` and `data-accent` on `<html>`); the default `teal` gets OrcaSlicer's exact
  tones in `index.css`, other accents derive theirs. The Tailwind scale `stone-*` is mapped onto the same greys in
  both modes, so existing `stone-*`/`dark:stone-*` pairs still fit; new code takes the tokens. Labels with `lbl`
  (small, muted, sentence case), figures and codes with `figure`, states with `led led-<status>` (the word in
  muted brackets in the monospaced face, `led-live` adds the blinking cursor; an empty `led` is a small square).
- Icons only where there is no word: a button with a word has no icon (a spinner while it works is fine), the
  navigation (rail, tab bar, the inventory's tabs) is text only, the current entry bold (the rail with a bar of
  `rail-mark` at its left edge, the tab bar with one above it, the inventory's tabs with a `mark` underline).
  Icons from lucide-react, plus our own pictograms in `components/icons.ts`: `Printer3D` (the 3D printer and the
  status “printing”), `Shelf` (inventory), `Nut` (parts). Paper printing gets `FileText`, never a printer
  symbol. The app icon and the logo are the logo mark of the design (`public/icon.svg`).
- Jobs in the lists are job cards (`JobCard`): a column on the left behind a hairline (`TicketStub`: the place
  in large figures, the build plate while printing, otherwise the status) and the state (`StatusLight`); the
  title link covers the whole card, the admin's quick actions sit below it. Closed jobs are plain rows.
- Inventory: a filament without a photo shows as a spool in its colour (`spool` with `--c`, also the colour
  swatches of the job form), a part as a nut; fill bars are round, ink-2, red below the minimum. Buttons that
  create something on a page (new item, location, category) are `btn-secondary`: on the desktop the rail's “New
  job” is the accent of every screen. Segmented controls: `seg` on the track, `seg-item` / `seg-item-active` (the
  chosen one filled with the accent); toggles `toggle` / `toggle-on`; progress bars `layer-bar` (round, mark while
  it runs, `layer-bar-warn`/`-ok`/`-bad`/`-quiet` for the other states).
- Page layout: every page starts at the same left edge (no centred containers); pages of the main navigation
  (no back button) keep the line under the title even without a subtitle, so their titles stand at one height. On
  the desktop the width is used: lists and sections go into columns (More in two or three columns, people,
  places and categories as card grids, Scan with the camera beside the number entry, Labels with the settings
  beside the preview); single forms keep a readable width. A button that creates something sits with its list:
  at the top of it, never alone in a corner of the head. The two first tabs of the inventory match: “+ New item”
  and “+ New location” are a wide secondary button heading the list, on the phone and the desktop alike (an empty
  list offers creating in its empty state instead); the items' bottom search panel on the phone keeps only the
  search and the filters. What a page fixes above the navigation sets `--bottom-panel` (`useBottomPanelHeight` in
  `client/lib/bottomPanel.ts`, today only the items' search panel), so toasts sit above it.
- Sign-in: a dark panel in the colour of the navigation beside the form (above it on the phone) with layer lines,
  the logo, the app's name and its tagline; on the desktop a small queue of three tickets as decoration, built
  from figures and status words of the catalogs only (no invented jobs).
- Dark mode through the Tailwind variant `dark:` (class on `<html>`, setting System/Light/Dark).
- The accent colour only through the accent tokens, never `amber-*`/`orange-*` directly; `warn` is for warnings
  only (wanted-by date soon, spool no longer in stock, change of printer, spool without an empty weight, QR codes
  that point to a local address). The one documented exception: “Medium” of the estimated stock in the
  inventory, a traffic light together with red and green. Main action `btn-primary`, a second main action and
  the plain ones `btn-secondary` (OrcaSlicer's grey button), quick actions discreetly with `btn-tonal`, cancel
  `btn-danger-line`.
- No secrets in the repo (`.dev.vars` is ignored, `.dev.vars.example` is checked in). No personal names, account
  names or addresses of real instances in docs and examples.
- API tests call the Worker directly with `createExecutionContext` and wait for `waitUntil`; they intercept
  outgoing requests (push services) with `stubOutbound` (test/api/helpers.ts).

## Access for AI agents

- **Instructions:** `docs/AGENT.md` describes the API for agents (token in `PQ_TOKEN`). Remote: every request
  with `-H "Authorization: Bearer $PQ_TOKEN"` (a token from More › For scripts and AI agents); without one 401.
  The inventory needs the token of an admin.
- **Reading locally:** `npx wrangler d1 execute printqueue --local --command "SELECT id, name, quantity FROM items"`
- **Writing:** through the API, because only there the filament calculation, validation and `updated_at` apply.
