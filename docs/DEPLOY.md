# Deploy – bruno workshop on Cloudflare

The app runs as one Cloudflare Worker (API + app) with D1 (database) and R2 (two buckets: the files of the jobs
and the photos of the inventory). The free Workers plan is enough for a group of friends. Run all commands in the
project folder. The app needs no secrets: users and PINs are in D1, and it generates the keys for push
notifications itself when they are first needed.

If you already run version 1.0.0 together with the separate inventory app, read
[Coming from two apps](#coming-from-two-apps) first.

## First-time setup

1. **Sign in** (opens the browser):

   ```bash
   npx wrangler login
   ```

2. **Create the database** and put the `database_id` it prints into `wrangler.jsonc` at the binding `DB`, in
   place of the one there (that one belongs to the author's instance and only works in that account). Answer
   Wrangler's question whether it should add the configuration itself with **No**: it would append a second
   entry instead of replacing the existing one.

   ```bash
   npx wrangler d1 create printqueue
   ```

3. **Create the two buckets** (R2 has to be activated once in the Cloudflare dashboard). Answer the question
   about adding the configuration with **No** here as well; `FILES` and `IMAGES` are in `wrangler.jsonc`
   already:

   ```bash
   npx wrangler r2 bucket create printqueue-files    # files of the jobs, backups
   npx wrangler r2 bucket create inventory-images    # photos of the inventory
   ```

4. **Create the tables:**

   ```bash
   npx wrangler d1 migrations apply printqueue --remote
   ```

5. **Create the first admin.** The script asks for the PIN or password without showing it (at least 8
   characters for admins):

   ```bash
   npm run user:create -- --name "Your name" --admin --remote
   ```

6. **Publish.** Your own language, names and accent colour: see [README](../README.md#configure).

   ```bash
   npm run deploy
   ```

   Wrangler shows the address, for example `https://printing-queue-app.<your-subdomain>.workers.dev`. The local
   sample data is not uploaded.

7. **Invite friends:** sign in to the app → **Users** → **New**. Enter a name, generate a PIN with “Random”,
   “Create account” and pass on the details shown (address, name, PIN).

8. **Fill the inventory (admins):** **Inventory** → “Add first item”. A new database has ten starter categories
   (Schrauben, Muttern … Filament, Sonstiges); their names and fields are German data and can be changed under
   Inventory › Categories. As soon as a filament spool with something left is in the inventory, the job form
   offers the materials and colours in stock; until then it offers the usual materials with typical prices.

9. **Camera for viewers (optional).** The printer's camera for people outside the VPN goes through Cloudflare
   Realtime. Create a Realtime (SFU) app in the Cloudflare dashboard (Realtime › Serverless SFU) and give the
   Worker its id and secret; each command reads the value from the input, so it appears on no command line:

   ```bash
   npx wrangler secret put REALTIME_SFU_APP_ID
   npx wrangler secret put REALTIME_SFU_APP_SECRET
   ```

   The Durable Object `CameraHub` comes with the next deploy (its migration is in `wrangler.jsonc`). Without the
   secrets the camera endpoints answer 503. The bridge connects by itself once it has the app access.

Your own domain: Cloudflare dashboard → Workers → `printing-queue-app` → Settings → Domains.

## The address in the QR labels

The QR codes of the inventory contain the full address (`…/item/12`). **Before you print the first labels**
decide under which address the app will run for good:

- If it stays at `*.workers.dev`, there is nothing to do: the labels take the address of the app.
- With a domain of your own set `"PUBLIC_BASE_URL": "https://print.example.com"` in `wrangler.jsonc` and deploy
  again. Then all labels point to that address, wherever they are printed from.

The scanner in the app recognises labels whatever host they name. A change of address therefore does not make
old labels useless, as long as you read them with the scanner of the app.

## On the phone

1. Open the address in Chrome (Android) or Safari (iPhone) and sign in. The device stays signed in as long as it
   is used at least every 180 days.
2. Android: Chrome menu → **Install app**. iPhone: Share → **Add to Home Screen**.
3. Press the icon for a while (Android): shortcut “New job”.
4. **Notifications:** switch them on in the app under **More › Notifications** (or through the hint on “My
   jobs”) and check with “Send test message”. On the iPhone that only works in the installed app (iOS 16.4 or
   newer), not in an ordinary Safari tab. You are notified about status changes, new messages and (admins) new
   jobs.

Offline the app shows what was loaded last (jobs, for admins also the inventory with its photos). Changes need a
connection. The QR scanner needs the camera and therefore HTTPS.

## Updates

The easiest way is a release (see below): push a tag, and GitHub Actions applies the migrations and deploys. By
hand it goes like this – new migrations **first**, then the code:

```bash
npx wrangler d1 migrations apply printqueue --remote
npm run deploy
```

Open apps then show “New version available – Reload”. A window that does not answer the new service worker
within 5 seconds (a page that failed to start, or one frozen in the background) is reloaded by it instead
(`public/sw-repair.js`, docs/ARCHITECTURE.md). The release that brings this reloads every open window once: older
pages never answer. A page that cannot start does not wait for a release either: the start watchdog in
`index.html` unregisters the service worker, clears the caches and reloads once; if that does not help it shows
“The app could not start” with a Reload button (docs/ARCHITECTURE.md, “Start watchdog”).

A file under `/assets/` that the deployed version does not have answers `404` (not the SPA fallback): the Worker
runs first for `/assets/*` (`run_worker_first` and the binding `ASSETS` in `wrangler.jsonc`).

Version 1.1.0 brings migration `0005_inventory`: it creates the tables of the inventory (`locations`, `categories`,
`items`) with the starter categories and changes nothing in the existing data. Without it the inventory, the
export and the weekly backup fail – so apply it before the deploy.

## Releases (automatically by tag)

Every tag `v*` pushed to GitHub starts `.github/workflows/release.yml`: check the version, formatting and tests,
apply the D1 migrations, build and deploy to Cloudflare, then create a GitHub release with the tag message. If a
step fails, nothing is deployed and no release is created. The tab **Actions** of the repo shows the progress
(or `gh run watch`).

### Once: Cloudflare access as a GitHub secret

1. **Create an API token:** Cloudflare dashboard → profile at the top right → **API Tokens** → **Create Token** →
   template **“Edit Cloudflare Workers”** → **Use template**. Under *Permissions* add the line
   **Account · D1 · Edit** with **+ Add more** (for the migrations). Choose your account under *Account
   Resources* and “All zones” under *Zone Resources*. **Continue to summary** → **Create Token** and copy the
   token – Cloudflare shows it only once.
2. **Look up the account ID:** `npx wrangler whoami` (column “Account ID”) or in the dashboard under
   **Workers & Pages** on the right.
3. **Store them at GitHub:** repo → **Settings** → **Secrets and variables** → **Actions** →
   **New repository secret**, twice: `CLOUDFLARE_API_TOKEN` (the token) and `CLOUDFLARE_ACCOUNT_ID` (the ID).
   Or in the project folder – `gh` asks for the value without showing it:

   ```bash
   gh secret set CLOUDFLARE_API_TOKEN
   gh secret set CLOUDFLARE_ACCOUNT_ID
   ```

**Your own language, names or colour** (as in `app.config.local.json`, see README “Configure”): repo →
**Settings** → **Secrets and variables** → **Actions** → tab **Variables** → **New repository variable**
`APP_CONFIG_JSON` with the JSON, for example `{"language": "de", "shortName": "My printer"}`. Without the variable
the values of `app.config.ts` apply (default language English). Or in the project folder:
`gh variable set APP_CONFIG_JSON --body '{"language": "de", "shortName": "My printer"}'`.

The token only has the rights of the template plus D1, so for example no access to DNS or billing. If it gets
lost or is no longer needed, delete it in the dashboard under **API Tokens** (and create a new one if needed).
Forks do not get the secrets – their tags deploy nowhere.

### Create a release

The version in `package.json` must match the tag, otherwise the workflow stops:

```bash
npm version 1.2.0 --no-git-tag-version          # package.json + package-lock.json
git commit -am "chore: version 1.2.0"
git tag -a v1.2.0 -m "Short description of the changes"
git push origin main v1.2.0
```

The workflow applies new migrations before the deploy; check migrations that delete data beforehand.

## Coming from two apps

Only for an installation that ran version 1.0.0 next to the separate inventory app:

1. Export the inventory in the old app (More › “Download current state”, or `GET /api/export`).
2. Load the file here as an admin under **More › Administration › Import & restore**. IDs stay as they are.
3. Keep the bucket `inventory-images`: this app serves the photos from it, and the old weekly backups under
   `backups/` are export files the import accepts as well.

Printed labels keep working: the scanner reads only the path, whatever address the label names.

## Forgot the admin PIN

```bash
npm run user:create -- --name "Your name" --admin --remote
```

Sets a new PIN, activates the account, lifts a sign-in lock of that name and signs out all devices of that
person.

## Phone test before the deploy (optional)

A Cloudflare quick tunnel makes the local dev server reachable under a random `https://….trycloudflare.com`
address (`vite.config.ts` allows these hosts). Camera and installation need HTTPS, so this is also the way to
try the scanner:

```bash
npx cloudflared tunnel --url http://localhost:5174
```

Locally the accounts of the sample data in `db/seed.sql` apply (for example Admin / 1234). While the tunnel runs,
anyone with the address can sign in with them – use it only briefly.

## Data and storage

- **Retention:** a daily cron trigger (3:30 UTC) deletes the files of picked-up and rejected jobs after 90 days.
  The jobs themselves stay in the archive for good, with their history. By hand: “Delete files now” in the job,
  or under **More › Storage & backups**.
- **Backups:** on Sundays the same cron run stores a JSON backup in R2 under `backups/` (users without PINs,
  jobs, history, the inventory and what the printer bridge reported: its events, machine jobs and filament
  bookings; no files, no photos, no API tokens, no live progress); the newest 5 stay. List, download and “Back up now”
  under **More › Storage & backups**, where “Download current state as JSON” gives the same content at once.
  Trigger it locally: `POST http://localhost:5174/cdn-cgi/local/explorer/api/local/scheduled?worker=printing-queue-app`
  with the body `{"cron":"30 3 * * *"}`.
- **Restoring the inventory:** **More › Administration › Import & restore** takes such a backup or export and replaces
  locations, categories and items with its content (the jobs and users in the file are ignored). Numbers stay,
  photos are not touched.
- **Restoring what the printer bridge reported:** `POST /api/admin/bridge-records/import` with the same file
  (docs/API.md, “Admin: export and backups”) adds the events, machine jobs and bookings the database does not
  have. It deducts nothing, so restore the inventory first. There is no button for it in the app yet.
- **Photos of the inventory** are in the bucket `inventory-images` and in no JSON backup; a deleted photo is
  gone.
- **D1 Time Travel:** Cloudflare can reset the database to any minute of the last 7 days
  (`npx wrangler d1 time-travel restore printqueue --timestamp=…`). Careful: it resets the whole database.
- **R2:** 10 GB on the free plan. STL files can be large (up to 50 MB each).

## Troubleshooting

| Message | Cause |
|---|---|
| The sign-in page shows “No account set up yet” | Step 5 is missing |
| `no such table: users` | Migrations are missing: step 4 |
| `no such table: items` after an update by hand | Migration `0005_inventory` is missing: see [Updates](#updates) |
| Wrangler does not find the database when migrating or deploying | `wrangler.jsonc` still has the `database_id` of another account: step 2. Delete extra entries Wrangler appended (`"remote": true`) |
| The deploy fails at the bucket `inventory-images` | The bucket does not exist in this account (step 3), or the Cloudflare API token may not use it |
| Sign-in works, but you are signed out again at once | The page was opened with `http://` instead of `https://` (the cookie is `Secure`; locally `localhost` is allowed) |
| “Too many failed attempts” | 5 wrong PINs per name or 10 per address in 15 minutes, 20 per name in 24 hours, or 30 over all in 15 minutes. Devices that are signed in keep working. Unlock at once: the admin sets a new PIN (or `npm run user:create` for the admin) |
| “Admins only” instead of the inventory | The account is not an admin: Users → role “Admin” (needs a new PIN of at least 8 characters) |
| The job form offers all the usual materials instead of those in stock; “Choose an existing filament spool” is missing | The inventory holds no filament spool with something left (spools with 0 g are not offered) – or, coming from two apps, the import has not been done yet |
| The camera of the scanner does not start | No HTTPS, or camera access is denied in the site settings of the browser. The number can be entered by hand |
| No notifications | Switch them off and on under More › Notifications, send a test message; iPhone only as the installed app |
| An upload breaks off with large files | Limit 50 MB per 3D model, 25 MB per PDF |

Logs: Cloudflare dashboard → Workers → `printing-queue-app` → Logs (observability is switched on).
