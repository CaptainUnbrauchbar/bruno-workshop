# API – bruno workshop

REST API of the Worker under `/api/*`: print jobs for everyone with an account, and the workshop inventory for
admins under `/api/admin/inventory/…` (read-only under `/api/inventory/…` for people an admin allowed to). The
printer bridge reports what happens on the machine to `/api/bridge/…` ([below](#printer-bridge-apibridge)). The machine-readable description (OpenAPI 3.1) is at
`GET /api/openapi.json` (after sign-in). This document explains the behaviour and shows the most important calls
with curl. Instructions written for AI agents are in [AGENT.md](AGENT.md).

## Basics

- **Base URL locally:** `http://localhost:5174` (`npm run dev`). In production the address of the Worker.
- **Format:** JSON in snake_case. Requests with a body need `Content-Type: application/json`, otherwise 415.
  Uploads (files of jobs, photos of items) send the file itself as the body.
- **Timestamps:** ISO-8601 UTC without milliseconds, for example `2026-12-11T14:03:00Z`. Dates as `YYYY-MM-DD`.
- **Lists** come wrapped: `{ "jobs": [...] }`, `{ "items": [...] }`, `{ "locations": [...] }` … Single objects
  come directly.
- **IDs** of the inventory are never reused. A printed QR label therefore never points to another item.

## Signing in

Two ways:

- **API token** (for scripts and AI agents): admins, and people an admin gave the permission `api_tokens`,
  create it in the app under **More › For scripts and AI agents** (everybody else gets 403 on `/api/tokens`). The
  token (`pq_…`) is shown only once and acts with the rights of the person who created it: the token of a friend
  reaches that person's jobs (and the inventory as far as they may read it), the token of an admin also
  everything under `/api/admin/…`, including the inventory. Taking the permission away deletes the person's
  tokens. No cookie and no CSRF header needed. Managing tokens, changing the PIN and changing the language
  only work signed in in the app (403 with a token). Jobs submitted with a token have **lower priority**
  (`via_api: true`): they go to the end of the queue, and new jobs from the app line up in front of them. Their
  place can therefore move back.
- **Bridge token** (for the printer bridge, admins only): made in the same place, with the kind “Printer bridge”
  (`POST /api/tokens` with `"kind": "bridge"`). It looks like any token (`pq_…`) and reaches only
  `/api/bridge/…` and, of the inventory, the filament spools: read them, create one, write the tag fields of
  one. Everything else answers 403 ([Printer bridge](#printer-bridge-apibridge)).
- **Session cookie** (as the browser does): `POST /api/auth/login` with name and PIN. Writing requests then also
  need an `Origin` header of the app (CSRF protection).

```bash
BASE=http://localhost:5174
J='Content-Type: application/json'

# With an API token
H=(-H "Authorization: Bearer pq_…")

# … or with the cookie
curl -c jar.txt -H "$J" -d '{"name":"Admin","pin":"1234"}' $BASE/api/auth/login
H=(-b jar.txt -H "Origin: $BASE")

curl "${H[@]}" $BASE/api/auth/me
# {"authenticated":true,"user":{"id":1,"name":"Admin","role":"admin","permissions":[]},"setup_required":false,
#  "language":null,"default_language":"en"}
```

`user.permissions` lists what an admin granted the person beyond the role: `jobs.3d` and `jobs.paper` (request
prints on that printer; without it `POST /api/jobs`, and moving a waiting job there with `PATCH`, answer 403
`forbidden`), `queue.position` (`queue_position` on one's own jobs; without it the field is `null`),
`camera.own` (the camera on one's own job while it prints and 10 minutes after), `camera.always` (the camera any
time; implies `camera.own`), `slicing.own` (slice one's own 3D jobs), `inventory.part`, `inventory.filament` and
`inventory.tool` (read the items of that kind, see “Reading the inventory”), `api_tokens` (create API tokens;
tokens never reach the camera). Admins have every permission; for them the list does not matter. Operating the
printer is for admins only.

`GET /api/auth/me` can be called without sign-in; then `authenticated` is `false`.

After too many wrong PINs the sign-in answers 429 with `Retry-After` in seconds: 5 per name or 10 per address in
15 minutes, 20 per name in 24 hours, or 30 over all in 15 minutes. Devices that are signed in and API tokens are
not affected.

Admins need a PIN or password of at least 8 characters wherever one is set for them (`POST /api/admin/users`,
`PATCH /api/admin/users/:id`, `POST /api/auth/pin`); whoever becomes an admin needs a new one in the same call.

**Windows / PowerShell:** in Windows PowerShell `curl` is an alias of `Invoke-WebRequest`; write `curl.exe`
there, or use Git Bash. The examples are written for Bash.

## Language

Error messages (`message`) come in the language of `Accept-Language` (`en` or `de`, weights with `q` are
respected), without a matching header in the default language of the instance (`default_language` in
`GET /api/auth/me`). The codes (`code`) are the same in every language – scripts should test them, not the text.

```bash
curl "${H[@]}" -H "Accept-Language: de" $BASE/api/jobs/99999
# {"error":{"code":"not_found","message":"Auftrag #99999 wurde nicht gefunden."}}
```

`PATCH /api/auth/me` sets your own language (it applies on all devices and to push notifications) – with a
session only, not with an API token; `null` = the default of the instance:

```bash
curl -b jar.txt -H "Origin: $BASE" -H "$J" -X PATCH $BASE/api/auth/me -d '{"language":"de"}'
```

Data is not translated. Two values have a fixed meaning in the inventory: the built-in fallback categories are
always called `Sonstiges` (for parts) and `Werkzeug` (for tools) in the API, also where the app shows them as
“Other” and “Tools”.

## Errors

Every error has the same form; `details` names the fields of a `validation_error`:

```json
{ "error": { "code": "validation_error", "message": "Invalid input – title: …", "details": [{ "path": "title", "message": "…" }] } }
```

| Code | Status | When |
| --- | --- | --- |
| `validation_error` | 400 / 411 / 413 / 415 | Invalid fields, broken JSON, wrong content type, upload without `Content-Length` or too large, wrong current PIN when changing the PIN, `weigh` on something that is not filament, `adjust` on estimated stock |
| `unauthorized` | 401 | Not signed in, session expired, wrong name or PIN, invalid API token |
| `forbidden` | 403 | Not an admin, job can no longer be changed, writing request with a cookie from a foreign origin (CSRF), tokens / PIN / language with an API token, a bridge token anywhere but on its own calls, `/api/bridge/…` without a bridge token or an admin's token |
| `not_found` | 404 | Job, item, location or photo does not exist; also jobs and files of other people and deleted files; unknown API path |
| `conflict` | 409 | Name taken, filament already taken off, location not empty or moved into its own sub-location, built-in category renamed or deleted, import into an inventory that holds data, NFC UID or Bambu spool ID of another item |
| `precondition_failed` | 409 | A conditional write whose precondition no longer holds: `PATCH …/spool-fields` with `if_current` when a field named has another value now; the stored values are in `error.current`, nothing was written |
| `rate_limited` | 429 | Too many wrong PINs, with `Retry-After`; too many camera viewers |
| `unavailable` | 502 / 503 | The camera for viewers: the app has no Realtime secrets (503), or Realtime refused or failed (502) |
| `internal` | 500 | Unexpected error, details in the log of the Worker |

---

## Jobs

```bash
# Own jobs with the place in the queue, the number of unread messages and the length of both queues
curl "${H[@]}" $BASE/api/jobs

# Submit (spool_id/color_hex optional: a spool from GET /api/filaments)
curl "${H[@]}" -H "$J" $BASE/api/jobs -d '{
  "printer": "3d",
  "title": "Mount for a bike light",
  "description": "For a 25 mm handlebar, black if possible.",
  "links": [{ "url": "https://www.printables.com/model/12345", "label": null }],
  "quantity": 2, "material": "PETG", "color": "Black", "needed_by": "2026-12-20"
}'
# material/color are free text. Fixed codes the app shows translated: material "undecided" (no idea, the admin
# chooses) or "any" (doesn't matter), color "any" (doesn't matter).

# Attach a file (raw body; kind = model | image | document). For models optionally volume and dimensions
# (the app computes them in the browser) for the filament estimate.
curl "${H[@]}" -X PUT -H "Content-Type: application/octet-stream" --data-binary @mount.stl \
  "$BASE/api/jobs/9/files?kind=model&name=mount.stl&volume_cm3=12.4&size_x=42&size_y=18&size_z=12"

# Change and withdraw – both only while it is waiting; after that it stays in the archive for good
curl "${H[@]}" -X PATCH -H "$J" -d '{"quantity":3}' $BASE/api/jobs/9
curl "${H[@]}" -X DELETE $BASE/api/jobs/9
```

Files: `model` (`.stl`, `.3mf`, `.obj`, `.step`, `.stp`, up to 50 MB), `image` (`.webp`, `.jpg`, up to 1 MB),
`document` (`.pdf`, up to 25 MB); at most 20 files per job. The type follows from the extension in `name`.
`DELETE /api/jobs/:id/files/:fileId` removes one; `GET /api/files/:fileId/:name` delivers it.

### What the printer reported (`machine`)

`GET /api/jobs/:id` – and only this call, so only the owner of the job and admins – carries `machine`: what the
printer bridge reported for the job. The lists do not have it. For a paper job, and before the bridge said
anything, it is empty (`progress: null`, empty lists).

```json
"machine": {
  "progress": {
    "job_id": 41, "state": "printing", "percent": 42, "layer": 120, "total_layers": 300,
    "remaining_minutes": 95, "expected_end_at": "2026-12-18T15:38:00Z",
    "captured_at": "2026-12-18T14:03:00Z", "received_at": "2026-12-18T14:03:01Z", "stale": false
  },
  "jobs": [
    { "job_id": 41, "filename": "bracket.gcode.3mf", "plate": 1, "state": "printing", "failure_reason": null,
      "outcome": null, "started_at": "2026-12-18T12:30:00Z", "ended_at": null, "print_seconds": null,
      "energy_wh": null, "energy_cost_eur": null, "print_error": null }
  ],
  "usage": [
    { "id": "0193e3a2-7c1e-7b3a-9d5e-2f1d3b4c5a6f", "job_id": 40, "spool_id": 7, "spool_name": "PETG Black",
      "spool_code": "F007", "material": "PETG", "color_hex": "#1A1A1A", "grams": 23.4, "cost_eur": 0.54,
      "status": "booked", "booked_at": "2026-12-17T19:20:00Z", "slot": { "ams_id": 0, "tray_id": 2 },
      "span": null, "runout": null }
  ],
  "totals": { "grams": 23.4, "filament_cost_eur": 0.54, "energy_wh": null, "energy_cost_eur": null }
}
```

- `progress`: the latest snapshot of the print, or `null`. `state` is `preparing`, `printing`, `paused`, or the
  end of the print: `finished`, `failed`, `cancelled`. Values the printer did not tell are `null`. **`stale: true`**
  means the app got no snapshot for more than 120 seconds: show “no current values”, not the numbers. An end
  state is never stale.
- `jobs`: the machine jobs (one plate of a sliced file each) the bridge reported for this job, oldest first:
  `state` `printing`, `completed`, `failed` or `cancelled`; `outcome` is what a person said when clearing the
  plate (`good`, `bad`); `energy_wh` / `energy_cost_eur` once the smart plug measures them. `print_error` is
  the printer's own reason a `failed` job failed, from the bridge's notice `print_failed` about it:
  `{ "code": 50364436, "message": { "en": "…", "de": "…" } }` – `code` the printer's error (shown as `0300-8014`)
  or `null`, `message` the bridge's text in both languages or `null` (show the code alone then); `null` without such
  a notice (none came, it came expired, or the bridge itself ended the job, such as `start_timeout`) and for every
  job that did not fail.
- `usage`: the filament the bridge booked, per spool and print. `status` `booked` (taken off the spool),
  `unassigned` (the slot had no spool: nothing deducted) or `spool_missing` (the spool was deleted). The sums are
  also in the job itself (`filament_used_g`, `filament_cost_eur`). `span` is the part of the print it covers when
  the spool changed or ran out (`from_percent`/`to_percent`, `from_layer`/`to_layer` or `null`), `null` for a whole
  print from one spool. `runout`: the filament ran out at the end of that part – `occurred_at`, `percent`, `layer`,
  `waited_seconds` (0: the printer went on by itself, then `went_on_from` names the slot; `null`: it never went on),
  `empty` (what a person answered to “was the spool empty?”, `null`: nobody yet), `corrected_g` (what “empty” took
  off the spool on top of `grams`), `answered` (`{ by, at }` for an answer given in the app), `weight_changed` (a
  person set the spool's weight after it ran out: that weight stays, nothing is corrected or asked) and `left_g`: set
  while the question is open, what the spool still has – `PUT /api/admin/inventory/bookings/:id/runout` answers it.
  Only admins read `spool_code`, `corrected_g`, `answered`, `weight_changed` and `left_g`; for the owner of the job
  they are `null` (`weight_changed` `false`).
- In the history (`GET /api/jobs/:id/events`) a status change the printer caused has `user_id` and `user_name`
  `null` and carries `bridge_event_id`, the id of the bridge's report that wrote it (`null` on every entry a
  person wrote, also one whose account is gone); a failed or cancelled print brings the job back to `queued` with
  a line that says so.

### The live state of a job (`GET /api/jobs/:id/progress`)

For a page – or a script – that stays with a job while it prints. One small answer, made for being asked again
and again; the owner of the job and admins, a job of somebody else is a 404, a paper job has no progress.

```bash
curl "${H[@]}" $BASE/api/jobs/9/progress
# {"status":"printing",
#  "progress":{"job_id":41,"state":"printing","percent":42,"layer":120,"total_layers":300,
#              "remaining_minutes":95,"expected_end_at":"2026-12-18T15:38:00Z",
#              "captured_at":"2026-12-18T14:03:00Z","received_at":"2026-12-18T14:03:01Z","stale":false},
#  "age_seconds":12,"plate":2,"plates_done":1,"revision":"printing|2026-12-18T13:20:00Z|2.1.0.2026-12-18T13:20:00Z|1"}
```

- `progress`: the latest snapshot of the bridge, as in `machine`; `null` when it sent none.
- **How fresh:** a snapshot is a fact for 120 seconds after the app received it. `age_seconds` says how old it
  was when this answer was made; add the time since you got the answer. After that – and whenever `stale` is
  `true` – say that there are no current values instead of showing the figures. A snapshot of the end of a print
  (`finished`, `failed`, `cancelled`) never goes stale. While `state` is `paused`, where the print stands is a
  fact, the time left and the end are not.
- `plate`: the plate of the file that prints, once the bridge reported the start of that machine job.
  `plates_done`: plates of the job that are finished and were not called failed. How many plates a job has in
  all the app does not know.
- `revision` changes whenever the status, a machine job or a filament booking of the job changes – and not with
  a new snapshot. Read `GET /api/jobs/:id` again when it changed, and only then.
- **How often:** every 30 seconds at most; the bridge sends no more often. The app's own page asks every 30 s
  while the job prints and the page is visible, once a minute while the printer is silent, and not at all for a
  job that waits, is done or closed.

### What the printer reported, report by report (`GET /api/admin/jobs/:id/bridge-events`)

Admins: the reports of the printer bridge about the machine jobs of a job, oldest first (the newest 200), each
with what it did. It answers why a job is back in the queue, or why it did not follow the printer.

```bash
curl "${H[@]}" $BASE/api/admin/jobs/9/bridge-events
# {"events":[{"id":"0193e3a2-…","type":"job_failed","job_id":41,"filename":"bracket.gcode.3mf","plate":1,
#   "occurred_at":"2026-12-18T14:13:00Z","received_at":"2026-12-18T14:13:02Z","result":"applied","reason":null,
#   "status_before":"printing","status_after":"queued","failure_reason":"print_failed","outcome":null,
#   "open_jobs":1}]}
```

`result` `applied`: the rule ran, `status_before` and `status_after` say what it did (equal: nothing changed).
`ignored` with `reason`: `superseded` – a person had set the status after the report happened; `request_closed`
– the job was picked up or rejected. `failure_reason` is the bridge's own word for a failed print, `outcome`
what a person said at the plate, `open_jobs` how many other machine jobs of the job the bridge still held.

## History (messages)

```bash
curl "${H[@]}" $BASE/api/jobs/9/events                       # messages and status changes, oldest first
curl "${H[@]}" -H "$J" -d '{"body":"Would grey work as well?"}' $BASE/api/jobs/9/comments
curl "${H[@]}" -H "$J" -d '{"last_event_id":12}' $BASE/api/jobs/9/read
curl "${H[@]}" -X DELETE $BASE/api/jobs/9/comments/12       # your own message (admins: any)
```

## Filament

What the job form offers: the filament spools of the inventory that have something left. Everyone with an
account may call it; it shows nothing else of the inventory.

```bash
curl "${H[@]}" $BASE/api/filaments
# {"connected":true,"error":null,"spools":[{"id":7,"name":"PETG Black","material":"PETG",
#   "color_name":"Black","color_hex":"#1A1A1A","manufacturer":"eSUN","remaining_g":930,
#   "price_per_kg":22.99,"image_url":null}, …]}

# Photo of a spool: the path is `image_url` of the spool (null without a photo)
curl "${H[@]}" -o spool.webp "$BASE/api/filaments/7/image/0b8f6c1e-6d1a-4c55-9a7e-2f1d3b4c5a6e.webp"
```

`connected` is `false` when the inventory holds no filament at all; the form then offers the usual materials
with typical prices.

## Notifications (web push)

Normally the app does this itself (More › Notifications).

```bash
curl "${H[@]}" $BASE/api/push/key                             # VAPID key for pushManager.subscribe
curl "${H[@]}" -X POST $BASE/api/push/test                    # test message to your own devices
curl "${H[@]}" $BASE/api/push/preferences                     # your switches per kind of notification
curl "${H[@]}" -X PATCH $BASE/api/push/preferences -d '{"request_printing":false}'
```

**Switches per kind** (they apply on all your devices; `default` is what holds until you set one). Everybody:
`request_printing` (your job is being printed), `request_done` (it is done), `request_other` (back in the queue,
rejected, picked up). Admins also: `print_finished` (the printer finished a print – clear the plate),
`print_failed` (the printer ended a print failed – with its text and code), `print_paused` (paused by the printer: the filament ran out, a filament change, an error; not a pause a person
made), `hms_error` (an error the printer reports). All are on by default. `PATCH` sets only the switches it names;
an admin-only one is a 400 for everybody else, and so is an empty body or an unknown kind:

```json
{ "preferences": [ { "event": "request_printing", "enabled": false, "default": true }, … ] }
```

---

## Camera for viewers (Cloudflare Realtime)

Signed in to the app only (never an API token): admins, people with `camera.always`, and people with `camera.own`
for a request of their own while its job prints and until 10 minutes after. The browser subscribes over WebRTC;
`src/client/lib/realtimeCamera.ts` does all of it. The contract with the bridge is `docs/CAMERA_CHANNEL.md` of the
umbrella repo.

```bash
# A viewer (a lease that keeps the bridge publishing): the SFU's offer, or "waiting" while nothing is published
curl -b cookies.txt -H "$J" -d '{"scope":{"kind":"request","request_id":17},"quality":"720p"}' $BASE/api/camera/viewers
# {"state":"waiting","viewer_id":"…","retry_ms":1000}   – ask again with "viewer_id" after retry_ms
# {"state":"offer","viewer_id":"…","publication_id":"…","session_id":"…","sdp":"v=0…"}

curl -b cookies.txt -X PUT -H "$J" -d '{"sdp":"v=0…"}' $BASE/api/camera/viewers/$VIEWER/answer   # 204
# Every 15 s; 403 = no longer allowed (the picture is ended), 404 = the lease expired (start over)
curl -b cookies.txt -X POST $BASE/api/camera/viewers/$VIEWER/heartbeat
# {"state":"live","publication_id":"…"}   – a new publication_id: subscribe again
curl -b cookies.txt -X DELETE $BASE/api/camera/viewers/$VIEWER                                   # 204

curl -b cookies.txt $BASE/api/camera/status
# {"state":"printing","percent":42,"layer":120,"total_layers":300,"remaining_minutes":95,
#  "expected_end_at":"2026-12-21T15:38:00Z","filament_hex":"#FF8800","own_request_id":17,"live":true,
#  "captured_at":"2026-12-21T14:03:00Z",
#  "updated_at":"2026-12-21T14:03:05Z","stale":false}
```

A person with `camera.own` only gets the figures (percent … filament colour) just while the running job is a
request of their own; `own_request_id` names it, never somebody else's request.

The printer bridge holds its control channel (`GET /api/bridge/channel`, a WebSocket with its token; its first
area is the camera) and announces its publication (`PUT /api/bridge/camera/publication` with its WebRTC offer, `DELETE
/api/bridge/camera/publication?publication_id=…`).

## Slicing for users

Signed in to the app only (never an API token): the owner of a waiting 3D request with `slicing.own`, and admins.
The printer bridge slices on the server through its control channel (`docs/SLICING_CHANNEL.md` of the umbrella
repo); the result becomes a job ON HOLD in the bridge's queue that an admin releases. Nothing here prints.

```bash
curl -b cookies.txt $BASE/api/slicing/catalog
# {"connected":true,"available":true,"reason":null,"nozzle":{"diameter_mm":0.4,"flow":"standard"},
#  "plate_type":"textured_pei","max_model_bytes":104857600,"mock":false,
#  "profiles":[{"id":"server:0.20mm Standard @BBL P2S","name":"0.20mm Standard @BBL P2S","layer_height_mm":0.2,
#               "variant":"standard","tree_supports":null,"supports":false}],
#  "model_formats":["stl","3mf"],"max_filaments":4,"max_copies":100,"max_models":16,"left_today":20}   – an older bridge: ["stl"], 1, 1 and 1
# reason: offline | nozzle_unknown | no_machine_preset | plate_unknown

# Slice an STL of the request: a spool of the inventory with filament left, or a material
curl -b cookies.txt -H "$J" -d '{"file_id":11,"profile_id":"server:0.20mm Standard @BBL P2S",
  "filament":{"kind":"spool","spool_id":7},"orient":true}' $BASE/api/slicing/requests/17      # 202
# {"id":"…","status":"requested",…}   – 409 one is under way, 429 the day's 20 are used up, 503 no bridge
# "copies":4 prints the model (or the whole plate of a project) four times, arranged by OrcaSlicer; 400 above `max_copies`
# "others":[{"file_id":13,"copies":2}] puts further STLs of the request on the same plate, each with its own number; 400 for
#   another file, more than `max_models` models, or more than `max_copies` pieces or `max_model_bytes` in all

# A plate of an unsliced 3MF project: everything in one `filament`, or `filaments` with one per colour of the project
curl -b cookies.txt -H "$J" -d '{"file_id":12,"plate":2,"profile_id":"server:0.20mm Standard @BBL P2S",
  "filaments":[{"colour":1,"filament":{"kind":"spool","spool_id":7}},
               {"colour":3,"filament":{"kind":"material","material":"PETG","color_hex":"#C1121F"}}]}' \
  $BASE/api/slicing/requests/17      # 202; 400 for a sliced file, more filaments than `max_filaments`, both or neither

curl -b cookies.txt $BASE/api/slicing/$SLICING        # every 2 s while it runs
# status requested → waiting (position: 1 = next) → fetching → slicing → importing → done | failed | cancelled
# done: result {print_time_seconds, filament_grams, layer_count, preview}, cost_eur (an estimate), job_id,
#       filaments [{colours, spool_id, material, color_hex, grams, purged_grams}] (grams with the purged part),
#       filament_changes, plate, current (the latest of the file and plate), outdated (spool_changed | file_deleted | request_changed)
curl -b cookies.txt $BASE/api/slicing/requests/17     # the slicings of the request, newest first
curl -b cookies.txt -X POST $BASE/api/slicing/$SLICING/cancel     # 202, while under way
curl -b cookies.txt -X POST $BASE/api/slicing/$SLICING/discard    # stopped, or its job on hold deleted, at the bridge
curl -b cookies.txt $BASE/api/slicing/$SLICING/preview -o preview.blp.gz   # application/gzip (BLP v1)
```

One slicing under way per person (one discarded while it ran counts until the bridge has ended it) and 20 a day,
whatever becomes of their requests (admins: no limit). One the bridge has not ended 30 minutes after it began fails as
`timeout` (the time in the line does not count); a result that comes after all is taken. Deleting the request or its
file, rejecting it or moving it to the paper printer discards its results; another spool, material or colour marks them
`outdated`, also one under way. Losing `slicing.own` or the account cancels what waits or runs. The request's owner and
admins see every slicing of it, whoever started it; only the person who did, and admins, cancel or discard one (403
otherwise). A person's slicing never takes the place of an admin's: while a job an admin sliced from the same file (and
plate) has not ended, theirs ends `failed` with `error.code` `sliced_by_admin`. Pushes: `slicing_ended` (the person's own slicing ended) and, for admins,
`request_sliced` (a requester's own slicing is done).

**Copies:** `copies` of a start (default 1) and of a slicing; the figures are those of all copies, and the job is one print.
When not all of them fit on the plate, the slicing ends `failed` with `error.code` `copies_do_not_fit`, and `error.detail`
says how many do (`16 of 40`) where it is known.

**Several models:** `others` of a start, and of a slicing with each `filename` (`[]` without any). They share the filament
and the profile; `rotate` turns the model of `file_id` alone, `orient` lays all of them down. It is one slicing and one job
of `file_id`. `error.detail` of `copies_do_not_fit` then counts all pieces (`16 of 50 pieces`). Deleting any of the files
discards the result.

**3MF projects:** `plate` is the plate's number in the project (`null` for an STL; without it a project with one plate is
sliced, one with several ends `failed` with `plate_missing`). The bridge reads the project and decides: `failed` with
`error.code` `project_invalid`, `project_unsupported`, `project_sliced`, `project_too_large`, `plate_missing`,
`plate_unknown_in_project`, `colours_missing`, `materials_mixed`, `too_many_filaments`, `colours_lost` or
`does_not_fit`. For `colours_lost` `error.detail` lists the project's colours that left nothing in the result (`2, 3`).
`warnings` may hold `objects_set_down` (an object floated above the bed and was set onto it) and `objects_arranged` (the
author's arrangement was given up). Every plate has its own result and job.

The bridge uploads a result's preview with `PUT /api/bridge/slicings/{slicing_id}/preview` (gzipped, at most
8 MiB) before it reports the end as the event `slicing_ended`; 404 for one nobody wants any more.

---

## Admin: jobs, users, storage

```bash
curl "${H[@]}" "$BASE/api/admin/jobs?status=queued&printer=3d"

# Status with a message (it lands in the history, the owner gets a push notification)
curl "${H[@]}" -X PATCH -H "$J" \
  -d '{"status":"rejected","comment":"Too large – can you upload it in parts?"}' $BASE/api/admin/jobs/8

# Mark as done with the filament used. This records spool, grams and cost only; it never changes the stock (the
# printer bridge deducts what a print used, a spool is corrected by weighing it). `deduct` is deprecated and
# ignored. For a job the bridge booked, `filament` is ignored (filament_deducted is true; status and comment apply)
curl "${H[@]}" -X PATCH -H "$J" \
  -d '{"status":"done","comment":"It is on the shelf.","filament":{"spool_id":7,"grams":23}}' \
  $BASE/api/admin/jobs/2

curl "${H[@]}" -X POST -H "$J" -d '{"direction":"top"}' $BASE/api/admin/jobs/4/move
curl "${H[@]}" -X DELETE $BASE/api/admin/jobs/6/files        # delete the files of a finished job right away

curl "${H[@]}" $BASE/api/admin/users
curl "${H[@]}" -H "$J" -d '{"name":"Jana","pin":"482913"}' $BASE/api/admin/users
curl "${H[@]}" -X PATCH -H "$J" -d '{"active":false}' $BASE/api/admin/users/5

# Permissions: set when creating (left out: jobs.3d, jobs.paper, queue.position, camera.own), or replaced as a
# whole with PATCH ([] = none). Without api_tokens the person's API tokens are deleted.
curl "${H[@]}" -H "$J" -d '{"name":"Jana","pin":"482913","permissions":["jobs.3d","inventory.filament"]}' $BASE/api/admin/users
curl "${H[@]}" -X PATCH -H "$J" -d '{"permissions":["inventory.part","inventory.filament"]}' $BASE/api/admin/users/5

# Storage
curl "${H[@]}" $BASE/api/admin/storage
curl "${H[@]}" -X POST $BASE/api/admin/storage/purge          # delete expired files now
```

## Admin: export and backups

`GET /api/admin/export` delivers everything as one JSON download
(`druckwarteschlange-YYYY-MM-DD.json`): `{ exported_at, users, jobs, events, inventory, bridge }` – users without
PINs, all jobs, the history, the inventory as `{ locations, categories, items, sequences }`, and what the printer
bridge reported as `bridge: { events, jobs, bookings }` (its events, its machine jobs and its filament bookings,
row for row as the app keeps them). Files of jobs, photos and API tokens are not included, and neither is the
live progress of a print: a snapshot is replaced every 30 seconds and worth nothing two minutes later.
`sequences` are the ID counters of the three inventory tables (the highest ID ever handed out, also of rows
deleted since), `code_counters` the next number per code letter (`{ "T": 43, "F": 8, "O": 14 }`). Every item and
location has a `code` (`T042` parts and tools, `F007` filament, `O013` locations): the number people read and
print, handed out by the server and never reused; the `id` stays the key.

Every Sunday (03:30 UTC) a cron trigger stores the same content in R2. The newest 5 backups stay.

Two parts of such a file come back: the inventory through [the import](#import-restore-from-a-backup), and the
bridge's records through `POST /api/admin/bridge-records/import` (body: the export or backup as it is; inventory
first):

```bash
curl "${H[@]}" -H "$J" -X POST $BASE/api/admin/bridge-records/import -d @druckwarteschlange-2026-12-13.json
# {"found":true,"imported":{"events":3,"jobs":1,"bookings":2},
#  "already_there":{"events":0,"jobs":0,"bookings":0},"without_request":{"events":0,"jobs":0,"bookings":0}}
```

- **It adds, it never replaces:** a row whose id the database has stays exactly as it is, nothing is deleted, and
  the same file a second time changes nothing (`already_there`). All of it is one transaction.
- **It deducts nothing:** a booking comes back as a record. What it took off its spool is in the inventory of the
  same file. A booking assigned to a spool afterwards keeps `assigned_at`, `original_spool_id` and `deducted`;
  `assigned_by` only if this database has that user (users come back through no import), otherwise `null`. A
  backup from before these four fields restores without them.
- **A record is linked to its job only if the database has that very job** – the same `id` and `created_at` as in
  the file's `jobs`. Jobs come back through no import, so in a database that was set up anew the ids of the file
  belong to other jobs: an event or a booking is then restored without the link (the spool and the grams of a
  booking stay), a machine job is left out (`without_request`: the events and bookings written without the
  link, and the machine jobs left out; a row that was already there is not counted).
- A file from before these records existed has no `bridge`: `found: false`, nothing changes. A row that does not
  fit refuses the whole file (400 with `details`: the first 20 problems, then one entry with how many more).

```bash
curl "${H[@]}" -OJ $BASE/api/admin/export
curl "${H[@]}" $BASE/api/admin/backups                        # { "backups": [{ "name", "size", "created_at" }] }
curl "${H[@]}" -X POST $BASE/api/admin/backups                # back up now (201)
curl "${H[@]}" -OJ $BASE/api/admin/backups/druckwarteschlange-2026-12-13T03-30-00Z.json
```

---

## Reading the inventory (with a permission)

Admins can let single people read the inventory: per kind of item, with the permissions `inventory.part`,
`inventory.filament` and `inventory.tool` (`PATCH /api/admin/users/:id`). Those people, and admins, read through `/api/inventory/`;
nothing there changes anything. Without any inventory permission it answers 403, without sign-in 401.

- `GET /api/inventory/items` – as `GET /api/admin/inventory/items` (same filters, same `Item` objects with every
  field), but only items of the kinds the person may read.
- `GET /api/inventory/items/:id` – one item; an item of another kind is 404.
- `GET /api/inventory/categories` – the categories of those kinds (fields, units, chips for showing the items).
- `GET /api/inventory/images/:key` – the photo of an item of those kinds; any other key is 404.

```bash
curl "${H[@]}" "$BASE/api/inventory/items?q=petg"
```

## Inventory (admins only)

Everything under `/api/admin/inventory/` needs an admin: a signed-in admin or the API token of one. Everybody
else gets 403, without sign-in 401.

### Items

#### Object `Item`

```json
{
  "id": 7,
  "code": "F001",
  "item_type": "filament",
  "name": "PETG Black",
  "category": "Filament",
  "location_id": 3,
  "quantity": 930,
  "min_quantity": 200,
  "stock_level": null,
  "unit": "g",
  "price": 22.99,
  "image_key": null,
  "notes": null,
  "attributes": {
    "material": "PETG", "hersteller": "eSUN", "farbe_name": "Black", "farbe_hex": "#1A1A1A",
    "durchmesser_mm": 1.75, "nenngewicht_g": 1000, "leergewicht_g": 250, "bruttogewicht_g": 1180,
    "temp_duese": "230–250", "temp_bett": "70–80", "nfc_uid": "04A1B2C3D4E5F6"
  },
  "weighed_at": null,
  "created_at": "2026-12-11T03:00:25Z",
  "updated_at": "2026-12-11T03:00:25Z",
  "location_path": "Filament dry box",
  "is_low": false,
  "filament_id": "GFG99"
}
```

- `item_type`: `part`, `filament` or `tool`.
- `attributes`: a flat object with values of type `string | number | boolean` (a `range` field of the category is
  always a string such as `"230–250"`, see Categories). Keys: lower-case letters, digits
  and `_`, starting with a letter, the unit as a suffix (`laenge_mm`). At most 50 entries. The keys are German
  (`hersteller` = manufacturer, `farbe_name` = colour, `nenngewicht_g` / `leergewicht_g` / `bruttogewicht_g` =
  nominal / empty / gross weight in g, `zusatz` = variant).
- `location_path`: the path of the location (`Shelf › Box`), `null` without one.
- `weighed_at`: when a spool was last weighed (`POST …/weigh`, or a gross weight typed into its form), `null`:
  never, and always for parts and tools. Read-only; it is part of the export and the backup, and the import reads
  it back (optional there, so older files still import).
- `stock_level`: `null` = counted stock (the normal case). For small parts nobody counts an estimated level
  `low` | `medium` | `high` (UI: Low / Medium / High). Parts only; `quantity` has no meaning then.
- `is_low` (“running low”): with estimated stock `stock_level = low`, otherwise `min_quantity` set and
  `quantity <= min_quantity`.
- `price`: purchase price in euros, `null` = unknown. For a `part` or `tool` per unit (`unit`, for example per piece or per
  metre), for `filament` for the whole spool; the reference then is the attribute `nenngewicht_g` (the filament
  as bought, for example 750). At most 4 decimals (the server rounds), never negative. The app computes price
  per kg and the value of the stock itself; the API does not deliver them.
- `filament_id` (derived, read-only): for filament the Bambu filament ID the printer gets for the spool –
  `attributes.tray_info_idx` when set, otherwise the default of `attributes.material` (see the spool fields);
  `null` for parts, tools and for a material without a default.
- `slicer_preset` (derived, read-only): for filament the name of the OrcaSlicer filament preset of its category
  (`slicer_preset` of the category, see Categories), for the bridge to pass on per AMS slot; `null` when the
  category has none, and for parts and tools. It changes with the category, not with the item (`updated_at` stays).

#### Spool fields (filament)

Every filament has three fields of its own, stored in `attributes` like the others (the scanning and the writing
of tags happen at the bridge's touch panel; the bridge writes the three when it links a spool, the app keeps the
values):

| Key | Meaning | Stored form |
| --- | --- | --- |
| `nfc_uid` | UID of the spool's NFC tag (an NTAG sticker, or a tag of a Bambu spool) | Upper-case hex without spaces, colons and dashes; 4, 7 or 10 bytes (8, 14 or 20 hex digits): `04:a1:b2:c3:d4:e5:f6` → `04A1B2C3D4E5F6` |
| `bambu_tray_uuid` | Spool ID of an original Bambu spool as the AMS reports it (`tray_uuid`) | 32 hex digits, upper case (spaces, colons, dashes removed), not all zeros |
| `tray_info_idx` | Bambu filament ID (`ams_filament_setting`), set by hand or by the bridge | Trimmed, case kept, 2–16 letters or digits, e.g. `GFL99`, `GFA00` |

- The server writes the stored form on `POST`, `PATCH` and import; an empty value removes the key, an invalid one
  is 400 with `details` (`path: "attributes.nfc_uid"`). Parts cannot carry the three keys (400), and a category
  cannot list them as fields.
- **`PATCH` merges them:** a spool field the `attributes` of a `PATCH` leave out keeps its stored value; `null` or
  an empty text removes it; any other value replaces it. So a client that read the item before the bridge linked
  a tag does not wipe the tag with its next save. An item becomes a part only when its spool fields are removed
  in the same `PATCH` (`"nfc_uid": null`), otherwise 400.
- **Unique:** no two items share an `nfc_uid`, nor a `bambu_tray_uuid`. Otherwise 409 `conflict`, naming the item
  that holds the value, with `details` for the field:

  ```json
  { "error": { "code": "conflict", "message": "The NFC tag 04A1B2C3D4E5F6 already belongs to “PLA White” (#12).",
               "details": [{ "path": "attributes.nfc_uid", "message": "Already belongs to “PLA White” (#12)" }] } }
  ```

- `tray_info_idx` is stored only when somebody sets it. Without it `filament_id` comes from the material, so it
  follows a change of the material: `PLA` and `PLA Matte` → `GFL99`, `PETG` and `PETG Matte` → `GFG99`, `TPU` →
  `GFU99`, `ABS` → `GFB99`, `ASA` → `GFB98`, `PA` → `GFN99`, `PC` → `GFC99` (the generic Bambu profiles). Further
  materials and variants: `PLA Silk` → `GFL96`, `PLA High Speed` → `GFL95`, `PETG HF` → `GFG96`, `PCTG` →
  `GFG97`, `PP` → `GFP97`, `PE` → `GFP99`, `PPS` → `GFT97`, `HIPS` → `GFS98`, `PVA` → `GFS99`, `BVOH` → `GFS97`,
  `PHA` → `GFR98`, `EVA` → `GFR99`. A fibre-filled material gets the generic profile of its variant: `PLA-CF` →
  `GFL98`, `PETG-CF` → `GFG98`, `PA-CF` (also `PA6-CF`, `PA12-CF`, `PAHT-CF`) → `GFN98`, `PPA-CF` → `GFN97`,
  `PPA-GF` → `GFN96`, `PP-CF` → `GFP96`, `PP-GF` → `GFP95`, `PE-CF` → `GFP98`, `PPS-CF` → `GFT98` (`PETG CF`,
  `PETG+CF` and `PETG-rCF` count too). Case, spacing and separators do not matter (`PETG-HF` = `PETG HF`); another
  material falls back to its longest leading words the table names (`PLA Silk Rainbow` → `GFL96`, `PLA Basic` →
  `GFL99`, `ASA-CF` → `GFB98`), else `null`.

#### `GET /api/admin/inventory/items/lookup` – the spool of a tag

For the bridge: the item with this `nfc_uid` or `bambu_tray_uuid`. Exactly one of the two parameters; it is
normalised like the stored form. 200 with the `Item`, 404 `not_found` when no item has it, 400 for an invalid
value or none or both parameters.

```bash
curl "${H[@]}" "$I/items/lookup?nfc_uid=04:A1:B2:C3:D4:E5:F6"
curl "${H[@]}" "$I/items/lookup?bambu_tray_uuid=A1B2C3D4E5F60718293A4B5C6D7E8F90"
```

#### `PATCH /api/admin/inventory/items/:id/spool-fields` – link a tag

For the bridge when it links a tag or a Bambu spool: changes only the spool fields sent (`nfc_uid`,
`bambu_tray_uuid`, `tray_info_idx`) and no other attribute, in one statement, so an edit, `adjust` or `weigh` at
the same moment keeps its values (unlike a `PATCH` of the whole item, which has to send all attributes). `null` or
`""` removes a field; a field not sent stays. The same rules as on a `PATCH` of the item: normalised, filament only
(400), unique (409 naming the holder, `details` path `attributes.nfc_uid`). 200 with the `Item`, 404 for an
unknown ID.

**Precondition `if_current`** (optional, for a writer that read the item first, as the bridge does): the values it
read of any of the three fields, `null` or `""` meaning "the item has none". The one `UPDATE` then also requires
every field named to still have that value (compared in the stored form, so case and separators of a UID do not
matter); of two writers that read the same state only one writes. The other gets **409 `precondition_failed`**
with the stored value of each field that differs in `error.current` (`null` = empty), `details[].path`
`if_current.<field>`, and nothing is written. The check comes before the uniqueness check. Without `if_current` the
call is unconditional, exactly as before; an app older than this feature ignores the field.

```bash
curl "${H[@]}" -X PATCH -H "$J" "$I/items/7/spool-fields" -d '{ "nfc_uid": "04:A1:B2:C3:D4:E5:F6" }'
curl "${H[@]}" -X PATCH -H "$J" "$I/items/7/spool-fields" -d '{ "nfc_uid": null }'   # remove the tag
# only if the spool still has no tag (409 precondition_failed when another tag got there first)
curl "${H[@]}" -X PATCH -H "$J" "$I/items/7/spool-fields" -d '{ "nfc_uid": "04A1B2C3D4E5F6", "if_current": { "nfc_uid": null } }'
```

#### `GET /api/admin/inventory/items` – list and search

| Parameter | Meaning |
| --- | --- |
| `q` | Search terms. Every word must occur in the code, the name, the category, the notes, the path of the location or an attribute **value** (not in a key). Case does not matter, `×` = `x`, `1,75` = `1.75`. A code is also found without its leading zeros (`t42` finds `T042`). |
| `type` | `part`, `filament` or `tool` |
| `category` | Category (case does not matter) |
| `location_id` | Only items directly at this location (for sub-locations: `GET …/locations/:id?recursive=1`) |
| `low` | `1` = only “running low” |
| `limit` | Page size, 1–500. Without it: every matching item in one answer |
| `offset` | Items to skip (default 0), in the order of the list |

```bash
I=$BASE/api/admin/inventory
curl "${H[@]}" "$I/items?q=m3"                     # screw M3×10 + threaded insert M3
curl "${H[@]}" "$I/items?q=m3%20messing"           # only the insert
curl "${H[@]}" "$I/items?low=1"                    # everything that should be reordered
curl "${H[@]}" "$I/items?type=filament"
curl "${H[@]}" "$I/items/7"
```

The answer is `{ "items": [...] }`, sorted by name, then ID; every item comes with all its fields and
`attributes`. To page through it (for example all spools for the bridge's copy: `type=filament`), ask with
`limit` and raise `offset` by `limit` until a page has fewer than `limit` items:

```bash
curl "${H[@]}" "$I/items?type=filament&limit=100&offset=0"
curl "${H[@]}" "$I/items?type=filament&limit=100&offset=100"   # … until fewer than 100 come back
```

A rename between two pages can move an item; the whole list in one answer (without `limit`) has no such gap.

#### `POST /api/admin/inventory/items` – create (201)

Only `name` is required, and for filament not even that (see below). Defaults: `item_type` = `part`, `category` =
`Sonstiges` (for `part`), `Filament` (for `filament`) or `Werkzeug` (for `tool`), `quantity` = 0, `attributes` = `{}`. `unit` comes from the category, otherwise from the language of
the request (`pcs` or `Stk`). Filament always has `g`. An unknown category is created without fields. A known
name is brought to the stored spelling (`schrauben` → `Schrauben`); that also holds for `PATCH`. For small parts
that are not counted send `"stock_level": "medium"` (or `low`/`high`) instead of `quantity`. Tools are always
counted (`stock_level` is ignored and stays `null`).

```bash
curl "${H[@]}" -H "$J" "$I/items" -d '{
  "name": "Sechskantmutter M3",
  "category": "Muttern",
  "location_id": 2,
  "quantity": 100,
  "min_quantity": 20,
  "price": 0.04,
  "attributes": { "gewinde": "M3", "form": "Sechskant", "material": "Edelstahl A2" }
}'
```

Filament: with `leergewicht_g` and `bruttogewicht_g` the server computes `quantity`. Without `name` it builds
the name from `material`, `zusatz` and `farbe_name` (empty ones drop out), for example “PLA Basic Weiß” or
“PLA Matte Schwarz”. If that gives no name (or it is missing for a part): 400 with `path: "name"`. `PATCH` never
renames.

```bash
curl "${H[@]}" -H "$J" "$I/items" -d '{
  "item_type": "filament",
  "category": "Filament",
  "location_id": 3,
  "min_quantity": 200,
  "price": 19.99,
  "attributes": { "material": "PLA", "zusatz": "Basic", "farbe_name": "Weiß",
                  "nenngewicht_g": 750, "leergewicht_g": 200, "bruttogewicht_g": 900 }
}'
# → name: "PLA Basic Weiß", quantity: 700, unit: "g"; a spool with 750 g for €19.99 = €26.65/kg
```

#### `PATCH /api/admin/inventory/items/:id` – edit

Only the fields sent change. **`attributes` is replaced as a whole**, so always send the complete object; a key
left out (or `null`) is removed. The exceptions are the keys others write while you may hold an old copy: the
spool fields `nfc_uid`, `bambu_tray_uuid` and `tray_info_idx` (the bridge links them), and for filament the gross
weight `bruttogewicht_g` (`adjust`, `weigh` and the usage the bridge books change it). Left out, they keep their
stored value; `null` (or `""`) removes a spool field. The gross weight follows the quantity as long as the empty
weight `leergewicht_g` is known: `null` there leaves the quantity as it is and the gross weight is derived again
(only without an empty weight does `null` remove it). So leave them out unless you mean to change them:
an old gross weight sent back would put the quantity of that moment back. `null` deletes `location_id`,
`min_quantity`, `price` or `notes`.

```bash
curl "${H[@]}" -X PATCH -H "$J" "$I/items/1" -d '{ "min_quantity": 100, "notes": "Compartment B2" }'
# A new colour for spool 7; its nfc_uid, the other spool fields and its gross weight (so its quantity) stay as
# they are (with "nfc_uid": null in the same object the tag would be removed)
curl "${H[@]}" -X PATCH -H "$J" "$I/items/7" -d '{ "attributes": { "material": "PETG", "farbe_name": "Blue",
  "farbe_hex": "#1E40AF", "nenngewicht_g": 1000, "leergewicht_g": 250 } }'
```

Estimated stock: set the level, or go back to counting (for filament `stock_level` is ignored and stays `null`):

```bash
curl "${H[@]}" -X PATCH -H "$J" "$I/items/1" -d '{ "stock_level": "low" }'                  # screws are running out
curl "${H[@]}" -X PATCH -H "$J" "$I/items/1" -d '{ "stock_level": null, "quantity": 180 }'  # count again
```

Change quantities with `adjust` or `weigh` rather than here. For filament in a PATCH: a changed
`bruttogewicht_g` (or `leergewicht_g`) decides the quantity; a `bruttogewicht_g` left out is the stored one, so a
new `leergewicht_g` gives `quantity = stored gross − new empty weight`. An explicitly set `quantity` only wins when
the gross weight stays the same. The app's edit form sends the gross weight only when the person typed a new one,
so a form left open does not undo a booking or a weighing made meanwhile.

A PATCH computes the new item from the one it read; written only while the item is still as read, so an `adjust`,
a weighing, a booking of the bridge or another save at the same moment is not undone: the PATCH reads again and
applies itself to the new state. Only when that happens twice in a row is the answer 409 `conflict` (the item
keeps being written): load it and send the change again.

#### `DELETE /api/admin/inventory/items/:id` – delete (204)

Also deletes the photo in R2.

#### `POST /api/admin/inventory/items/:id/adjust` – change the quantity

`delta` positive = added, negative = taken out. It runs atomically in one SQL statement; the quantity never
becomes negative. For filament `bruttogewicht_g` follows (`= leergewicht_g + quantity`). With estimated stock
(`stock_level` set) the answer is 400 `validation_error` with a hint to `PATCH { "stock_level": … }`.

```bash
curl "${H[@]}" -H "$J" "$I/items/1/adjust" -d '{ "delta": -5 }'    # 5 screws taken out
curl "${H[@]}" -H "$J" "$I/items/3/adjust" -d '{ "delta": 20 }'    # 20 magnets bought
```

#### `POST /api/admin/inventory/items/:id/weigh` – weigh a filament spool

Sets `quantity = max(0, bruttogewicht_g − leergewicht_g)` and stores the gross weight. Only for filament with a
stored `leergewicht_g`, otherwise 400. The other attributes stay as they are, also a spool field the bridge links at
the same moment (as with a PATCH: read again on a miss, 409 after two).

```bash
curl "${H[@]}" -H "$J" "$I/items/7/weigh" -d '{ "bruttogewicht_g": 800 }'
# → quantity: 550
```

#### Filament usage: the bookings of the printer bridge

The bridge books the filament a print used (`POST /api/bridge/bookings`, below). These routes show those bookings
in the inventory, assign one that deducted nothing afterwards (with a count for a notice), and answer “was the
spool empty?” for a print whose filament ran out. Admins only; a bridge
token is refused.

- `GET /api/admin/inventory/items/:id/usage` – what prints took from one spool: `total_g` and `count` of all its
  bookings, `weighed_at` (the last weighing by `weigh` or a gross weight typed into its form, `null`: never), and `bookings` newest first (at most 200), each with `occurred_at`, `grams`, `cause` (`completed`,
  `failed`, `cancelled`) and `share`, `request` (`{ id, title }`, `title: null` once deleted; `null` for a print
  without one), `job` (`{ id, filename, plate }`, the file only where the app heard the job's start), `slot`,
  `cost_eur`, `remaining_before_g`/`remaining_after_g`, `assigned` (`{ by, at }` when an admin assigned it
  afterwards, else `null`) `deducted` (`false`: assigned without deducting, the weight did not change) and `corrected_g` (what “the spool
  was empty” took off on top, else `null`). Weighings and corrections by hand change a spool's weight too and are not in it: the
  inventory keeps no history of those. 404 when the item is not a filament spool.
- `GET /api/admin/inventory/bookings/open` – the bookings that deducted nothing, newest first: `status`
  `unassigned` (the slot had no spool) or `spool_missing` (`missing_spool_id`, a spool that no longer exists),
  with what the booking knows (`material`, `color_hex`, `filament_index`, request, file, slot, grams). Empty when
  every booking has its spool.
- `GET /api/admin/inventory/bookings/open/count` – `{ "count": 2 }`: how many of them there are, for a notice.
- `POST /api/admin/inventory/bookings/:id/assign` `{ "spool_id": 7 }` – takes the booking off that spool once, by
  the rule of a booking that came with its spool: never below 0 (`remaining_after_g` 0 with a
  `remaining_before_g` below `grams` says the spool ran short), `bruttogewicht_g` follows, the request's sums are
  counted again. It records who assigned it and when. `"deduct": false` gives the booking its spool without taking
  anything off – for a spool weighed after the print (`weighed_at` later than `occurred_at`), whose weighing holds
  those grams already; the answer's `deducted` says which. 409 `conflict` when the booking has its spool already
  (also a second assignment at the same moment: nothing is deducted twice), 400 with `details` `spool_id` when that
  item is no filament spool or is deleted at the same moment (the booking stays open), 404 for an unknown booking.

- `PUT /api/admin/inventory/bookings/:id/runout` `{ "empty": true }` – the answer to “was the spool empty?” when
  the filament ran out during the print and nobody answered while it ran. `true` sets the spool to 0 g (the answer's
  `corrected_g` says how much that was; the request's sums stay what the print took), `false` leaves it as it is.
  It never takes more than what was left when the spool ran out: with a weight a person set after that (weighed, filled
  again, changed by an amount) nothing is corrected, and the answer says `weight_changed: true`.
  Once: 409 `conflict` when the question is answered already or there is nothing to ask (no run-out, no spool),
  404 for an unknown booking.

```bash
curl "${H[@]}" -H "$J" "$I/bookings/0193e3a2-7c1e-7b3a-9d5e-2f1d3b4c5a6e/assign" -d '{ "spool_id": 7 }'
# {"spool_id":7,"grams":30,"remaining_before_g":930,"remaining_after_g":900,"cost_eur":0.69}
```

### Photos

Photos are in R2 under `items/{id}/{uuid}.webp` (or `.jpg`) and are served only through the Worker. The app
shrinks them to 800 px width and less than 100 KB first.

- `PUT /api/admin/inventory/items/:id/image` – upload or replace. The body is the image itself (`image/webp` or
  `image/jpeg`, at most 300 KB). Answer: the item with the new `image_key`; a photo that was there is deleted.
  Errors: 415 (another type), 413 (too large), 400 (empty, or the content does not match the type), 404 (no such
  item).
- `DELETE /api/admin/inventory/items/:id/image` – remove. Answer: the item with `image_key: null`.
- `GET /api/admin/inventory/images/:key` – `key` is the `image_key` of the item. Answer with
  `Cache-Control: private, max-age=31536000, immutable` (the key changes with every new photo).

```bash
curl "${H[@]}" -X PUT -H "Content-Type: image/webp" --data-binary @photo.webp "$I/items/1/image"
curl "${H[@]}" -o photo.webp "$I/images/items/1/0b8f6c1e-6d1a-4c55-9a7e-2f1d3b4c5a6e.webp"
```

### Locations

```json
{
  "id": 2,
  "code": "O003",
  "name": "Screw assortment box",
  "parent_id": 1,
  "notes": "Compartments A1–D6",
  "created_at": "2026-12-11T03:00:25Z",
  "path": "Workshop shelf › Screw assortment box",
  "depth": 1,
  "item_count": 3,
  "child_count": 0
}
```

`item_count` and `child_count` count only direct items and direct sub-locations.

- `GET /api/admin/inventory/locations` – a flat list in tree order: parents before children, siblings
  alphabetically. With `depth` the tree can be indented.
- `GET /api/admin/inventory/locations/:id` – the location with `children` (direct sub-locations) and `items`.
  With `?recursive=1` the items of all sub-locations come along.
- `POST /api/admin/inventory/locations` – create (201): `{ "name": "…", "parent_id": 1, "notes": "…" }`, only
  `name` is required.
- `PATCH /api/admin/inventory/locations/:id` – rename or move. `parent_id: null` makes the location a root. A
  location cannot be moved into itself or one of its sub-locations (409).
- `DELETE /api/admin/inventory/locations/:id` – delete (204). Only when the location holds neither
  sub-locations nor items, otherwise 409.

```bash
curl "${H[@]}" "$I/locations/1?recursive=1"
curl "${H[@]}" -H "$J" "$I/locations" -d '{ "name": "Kiste Elektronik", "parent_id": 1 }'
curl "${H[@]}" -X PATCH -H "$J" "$I/locations/2" -d '{ "parent_id": 3 }'
```

### Categories

A category defines which fields appear when an item is created, which unit new items get and which values show
as chips on the card. Items refer to their category by name (`items.category`, case does not matter).

- **Starter set** of a new database: Schrauben, Muttern, Unterlegscheiben, Einschmelzgewinde, Magnete,
  Stellringe, Spindeln, Lager, Filament, Sonstiges, Werkzeug, Handwerkzeug, Messwerkzeug and Elektrowerkzeug.
  They are data and can be renamed, except the three built-in ones.
- **Filament categories** always have the fields `nenngewicht_g`, `leergewicht_g` and `bruttogewicht_g`. They are
  not in `fields` and must not appear there. Unit always `g`, never estimated.
- **Filament type and OrcaSlicer preset:** a filament category can stand for one filament type (for example all
  spools of one third-party PLA). Its `slicer_preset` is the name of the owner's OrcaSlicer filament preset for
  those spools, exactly as OrcaSlicer shows it (free text, trimmed, one line, at most 120 characters; not checked
  against OrcaSlicer); `null` or `""` removes it. Every spool of the category carries it as its derived
  `slicer_preset`, and the bridge passes it on per slot so that the OrcaSlicer plug-in selects that preset. Only
  filament categories have one (400 otherwise), also in an import, which checks it the same way. Bambu spools need
  none: they are matched by their `filament_id`.
- **Tool categories** (`item_type: "tool"`) allow custom units (default `Stk`/`pcs`) and are never estimated (`estimate: false`).
- **“Filament”, “Sonstiges” and “Werkzeug”** cannot be renamed or deleted (409); their fields can be changed.

```json
{
  "id": 1,
  "name": "Schrauben",
  "item_type": "part",
  "unit": "Stk",
  "estimate": true,
  "fields": [
    { "key": "gewinde", "label": "Gewinde", "kind": "select", "options": ["M2", "M2.5", "M3"] },
    { "key": "laenge_mm", "label": "Länge", "kind": "number", "unit": "mm" },
    { "key": "norm", "label": "Norm", "kind": "text" }
  ],
  "summary": ["gewinde", "laenge_mm"],
  "slicer_preset": null,
  "item_count": 12,
  "created_at": "2026-12-11T14:03:00Z",
  "updated_at": "2026-12-11T14:03:00Z"
}
```

| Field | Meaning |
| --- | --- |
| `estimate` | New items are estimated by default (Low / Medium / High) instead of counted |
| `fields[].kind` | `text`, `number`, `range` (a numeric range, see below), `select` (suggestions from `options`, free input stays possible), `color` |
| `fields[].unit` | Only for `number` and `range` |
| `fields[].default` | Preset of new items, matching the kind (a number, a range text such as `"230–250"`, or `#RRGGBB`) |
| `summary` | Up to 4 keys from `fields` for the chips on the card |
| `slicer_preset` | Filament categories: name of the OrcaSlicer filament preset for their spools, `null` = none |

**Ranges.** A field of the kind `range` holds a numeric range, for example the nozzle and bed temperature of a
filament (`temp_duese`, `temp_bett` in the Filament category). The stored value is a text: `"230–250"` (en dash,
min ≤ max) or `"240"` when both ends are the same. When you write an item (`POST`, `PATCH`) the server accepts
a number (`240`), `"240"`, `"230-250"`, `"230 – 250"`, `"230 to 250"`, `"230 bis 250"`, a trailing `°C` and comma
decimals, swaps a reversed pair, and stores the canonical text; reading always returns the canonical text. Split
it at the en dash for min and max. Anything else (letters, negative numbers, more than two values, above 10 000)
is `400` with the field in `details` (`attributes.temp_duese`). One decimal place at most.

- `GET /api/admin/inventory/categories` – all categories alphabetically as `{ "categories": [...] }`.
- `POST /api/admin/inventory/categories` – create (201). Only `name` is required. Defaults: `item_type` = `part`,
  `unit` = `pcs` or `Stk` (language of the request), no fields, no `slicer_preset`. Name taken → 409. Duplicate keys, the fixed
  filament keys or `summary` keys without a field → 400 with `details`.
- `PATCH /api/admin/inventory/categories/:id` – change or rename. `fields` and `summary` are replaced as a whole.
  Without `summary`, keys of removed fields drop out of the chips. Removed fields delete no values: they stay
  with the items as free attributes. Renaming changes the category of all its items in one go (they keep its
  `slicer_preset`). `item_type` is fixed. `slicer_preset` left out stays as it is.
- `DELETE /api/admin/inventory/categories/:id` – delete (204). Its items go to “Sonstiges” (filament to
  “Filament”, tools to “Werkzeug”), their values stay as free attributes.

```bash
curl "${H[@]}" -H "$J" "$I/categories" -d '{
  "name": "Kabel", "unit": "m",
  "fields": [
    { "key": "querschnitt_mm", "label": "Querschnitt", "kind": "number", "unit": "mm" },
    { "key": "farbe", "label": "Farbe", "kind": "select", "options": ["Rot", "Schwarz", "Blau"] }
  ],
  "summary": ["querschnitt_mm", "farbe"]
}'
curl "${H[@]}" -X PATCH -H "$J" "$I/categories/1" -d '{ "name": "Zylinderschrauben" }'
# The OrcaSlicer preset of a filament type (category 12 holds all spools of one third-party PLA)
curl "${H[@]}" -X PATCH -H "$J" "$I/categories/12" -d '{ "slicer_preset": "Sunlu PLA+ @BBL P2S" }'
```

### Import (restore from a backup)

`POST /api/admin/inventory/import` takes an export file as the body: an export or a stored backup of this app
(its part `inventory` is used) or the JSON export of the former inventory app (`locations`, `categories`, `items`
at the top level). In the app: More › Administration › Import & restore.

- It **replaces** locations, categories and items as a whole, in one transaction, and merges nothing. If the
  inventory already holds locations, items, or categories that were changed or added, it needs `?replace=true`;
  without it the answer is 409 and nothing changes.
- **IDs and timestamps stay** as they are in the file – printed QR labels and `spool_id` of the jobs point to
  them. Afterwards the ID counter of each table is at least 1000 above the highest imported ID (a higher value
  in `sequences` of the file wins), so that IDs of deleted rows are never handed out again.
- **Codes:** a row keeps its `code` when it fits its kind and is unique in the file; every other row (also all
  rows of an old file without codes) gets the next free number, above the database's counters and
  `code_counters` of the file. Counters are never lowered.
- Categories are linked by name. “Filament” and “Sonstiges” exist afterwards in any case; a category that items
  name but the file does not contain is created without fields.
- Derived fields of an export (`path`, `depth`, `item_count`, `child_count`, `location_path`, `is_low`,
  `filament_id`) and everything else in the file are ignored. Photos are not touched: `image_key` points into the bucket, which
  stays as it is.
- A file with contradictions (an ID twice, a parent or location that is missing, a category name twice, a cycle
  of locations, an invalid spool field) is refused with 400 and `details`; nothing changes then. Spool fields
  come over in their stored form; an `nfc_uid` or `bambu_tray_uuid` on two items of the file is a 409.

```bash
curl "${H[@]}" -H "$J" --data-binary @druckwarteschlange-2026-12-13.json "$I/import?replace=true"
# {"imported":{"locations":3,"categories":10,"items":8},"added_categories":[],
#  "replaced":{"locations":3,"categories":10,"items":8},
#  "sequences":{"locations":1003,"categories":1010,"items":1008}}
```

### Status

`GET /api/admin/inventory/status` delivers the row counts (`counts`: `locations`, `categories`, `items`), the ID
counters (`sequences`) and `public_base_url`, the base address of the QR labels (the Worker variable
`PUBLIC_BASE_URL`; `null` = the address of the app).

---

## Printer bridge (`/api/bridge/…`)

The bridge (`bruno-bridge`, on the home server at the printer) reports what happens on the machine, so that the
jobs here follow it. It starts every call; nothing else calls these paths. The contract both sides are built
against is `docs/BRIDGE_APP_CHANNEL.md` in the umbrella repo `bruno` (contract 1); this section is the same from
the app's side. Below, a **request** is a job of this app (a friend's wish) and a **machine job** is one plate on
the printer, known here by the bridge's id.

**Who may call:** a bridge token, or the API token of an admin (the token a bridge had before bridge tokens
existed). Everybody else gets 403, also a signed-in browser. A bridge token stops working when the admin who
made it is deactivated or no longer an admin, and `GET /api/auth/me` does not know it.

**What a bridge token reaches** – `/api/bridge/…` and these five calls for the bridge's copy of the filament
spools; every other route of the app answers 403 (`src/worker/lib/bridgeScope.ts`):

| Call | With a bridge token |
| --- | --- |
| `GET /api/admin/inventory/items?type=filament` | The list of spools. `type=filament` must be there: 403 without it or with another kind |
| `GET /api/admin/inventory/items/:id` | A spool. A part or a tool: 404, as if it did not exist |
| `POST /api/admin/inventory/items` | A new spool: `"item_type": "filament"` must be there, 403 otherwise. `category`, when sent, must be a filament category the inventory has: another kind's category or an unknown name is a 400 (`details[].path` `category`); the bridge creates no categories |
| `PATCH /api/admin/inventory/items/:id/spool-fields` | The tag fields of a spool (`nfc_uid`, `bambu_tray_uuid`, `tray_info_idx`), optionally with `if_current` (the values read, 409 `precondition_failed` when stale); 404 for a part or a tool |
| `PATCH /api/admin/inventory/items/:id` | Only `{ "attributes": { … } }` (any other field: 403; no `attributes`, or one that is no object: 400), and of the attributes **only the tag fields are written**, exactly as by `spool-fields`. Every other attribute sent is dropped without an error. 404 for a part or a tool |

The last call is there because the bridge still links a spool by sending back all the attributes it read; that
copy may be old (a booking has changed the weight since), so nothing but the tag fields is taken from it. It goes
once the bridge links through `spool-fields`. A bridge token cannot change a quantity, a weight, a name, a price,
a location or the kind of an item, cannot delete anything, and reads no part, tool, location or category.

**Limits** (the app runs on the Workers Free plan): 5 events or 10 bookings a call, bodies up to 64 KiB (413
above), one progress snapshot per request every 30 seconds.

**The status of the answer says it all,** so a sender needs to read nothing else:

| Status | Meaning | The bridge |
| --- | --- | --- |
| 200 | Every item of the call is done with; the body tells what became of each | Delivered |
| 400, 413, 415 | The call does not fit and never will (`validation_error` with `details`) | Parks it: no retry |
| 401, 403 | The token is wrong or may not call this | Pauses until its settings are right |
| 404 | Progress and model files only: no such request (or file) | Progress: sends no further snapshot for this machine job |
| 5xx, 429 | The app failed; nothing of the failing item was stored | Sends the same call again |

**Exactly once:** every event and every booking has an id, a UUID the bridge makes when it queues the item: `id`
in the body, or – for a call with exactly one item – the header `Idempotency-Key`, as the bridge's outbox sends
it. A repeat is answered with the first result and `"duplicate": true` and has no second effect.

- **An id the app has acted on is always answered 200**, never 409 or 422 – also when the body that comes with
  it no longer fits (the bridge parks an entry on a 4xx for good). And two calls with the same id at the same
  moment cannot both act: everything an item does is one database transaction that begins by storing the id.
- **Ids are kept for good:** nothing is ever removed from `bridge_events` and `bridge_bookings`; the rows are also
  what `machine` shows. An entry that waited for weeks in the bridge still has one effect only.
- **A 4xx is only for the body itself** – something no state of the app can make right: not JSON (400), a field
  that is missing, of the wrong type or out of range (400, `details[].path` such as `bookings.0.grams`), no id
  (400, `events.0.id`), no items or too many (400), too large (413), not sent as JSON (415). All of them are
  `validation_error`. Whatever depends on a state is a 200 with a `result`: an unknown or deleted spool, an
  unknown, closed or paper request, an unknown event type, a notice past its time, a repeat.

```bash
B=(-H "Authorization: Bearer pq_…")     # a bridge token
curl "${B[@]}" $BASE/api/bridge/hello
# {"contract":1,"contracts":[1],"app_version":"1.9.0","now":"2026-12-18T14:03:00Z","token":"bridge",
#  "limits":{"events_per_call":5,"bookings_per_call":10,"body_bytes":65536,
#            "progress_interval_seconds":30,"progress_stale_seconds":120},
#  "event_types":["job_started","job_completed","job_failed","job_cancelled","job_outcome","job_removed",
#                 "print_finished","print_failed","print_paused","hms_error"]}
```

`GET /api/bridge/hello` changes nothing: the bridge asks it before it sends anything else. `token` is `bridge`
or `personal` (an admin's own token).

### `POST /api/bridge/events` – what happened to a machine job

```bash
curl "${B[@]}" -H "$J" $BASE/api/bridge/events -d '{ "events": [ {
  "id": "0193e3a2-7c1e-7b3a-9d5e-2f1d3b4c5a6e",
  "type": "job_completed",
  "occurred_at": "2026-12-18T14:03:00Z",
  "job": { "id": 41, "request_id": 7, "filename": "bracket.gcode.3mf", "plate": 1 },
  "data": { "open_jobs": 0, "print_seconds": 5321, "energy": null }
} ] }'
# {"results":[{"id":"0193e3a2-…","result":"applied","duplicate":false,
#              "request":{"id":7,"status":"done","changed":true}}]}
```

Every event has `id` (see above), `type`, `occurred_at` (ISO 8601 UTC; the time on the machine), and per type
`job` (`id`, `request_id`, `filename`, `plate`), `data` and `expires_at`. Events are applied in the order of the
array. Fields the app does not know are dropped, never refused.

**Job events** – `job` with a `request_id` is required. A job event never expires: an `expires_at` sent with one
is ignored, whatever it says. `data` of `job_started` may be left out or `null`.

| `type` | `data` | The request becomes |
| --- | --- | --- |
| `job_started` | `estimated_seconds`? | `printing` |
| `job_completed` | `open_jobs`, `print_seconds`?, `energy`? | `done` when `open_jobs` is 0, otherwise `printing` |
| `job_failed` | `open_jobs`, `reason`, `printed_share`?, `print_seconds`?, `energy`? | back to `queued` – if the app saw this job start, or if it never printed, `open_jobs` is 0 and the request is `printing` |
| `job_cancelled` | `open_jobs`, `printed_share`?, `print_seconds`?, `energy`? | back to `queued` – under the same two conditions |
| `job_outcome` | `outcome`: `good` \| `bad` | `bad`: back to `queued`; `good`: unchanged |
| `job_removed` | `open_jobs` | when it is `printing` and `open_jobs` is 0: `done` if a machine job of it completed, otherwise `queued` |

Three rules stand above the table:

1. **Closed requests never change:** `picked_up` and `rejected` (`ignored`, `request_closed`).
2. **A person decides last:** an event whose `occurred_at` is older than the last status change a person made on
   the request is stored and answered `ignored` with the reason `superseded`. It changes no status, writes no
   line and sends no push; what it says about the machine job (`machine.jobs`, the end of its progress) is kept.
   So events that arrive late – the app was unreachable, a print ran, somebody set the request by hand – do not
   redo what that person decided. An event from the same second or later runs its rule on the status it finds.
   A status change by a person is a status line of the history that no event wrote (`job_events.bridge_event_id`
   is `NULL`; the lines the app writes for an event carry that event's id). A message without a status change
   does not count.
   **The two clocks:** `occurred_at` is the bridge's time, the person's change the app's. The bridge sends its
   clock with every call – the header `X-Bridge-Time`, the moment this attempt is sent – and the app adds the
   difference to its own clock to `occurred_at` before it compares. A bridge three minutes behind does not have
   its fresh events thrown away as late, one that is ahead does not push a late event past a person's decision.
   Without the header, or with a value that is no timestamp, the times are compared as they are; a difference
   of more than 24 hours is ignored and logged once. What is stored stays the bridge's own time.
3. **`done` is held back while a part is missing:** when the table says `done`, the request goes back to
   `queued` instead (with the line “Not complete yet: a part that failed still has to be printed again.”) as long
   as a machine job of it that printed and gave no good part – it failed or was cancelled after its start, or
   was called `bad` – has no replacement **of its own**: a completed machine job of the same `filename` and
   `plate` that was queued after the loss. One replacement makes good one lost job, and a job that was queued
   anyway is none: two copies of a plate as two jobs, the first fails, the second completes – one copy is
   missing, the request is not `done`. Which jobs were queued after a loss the app tells from `open_jobs` in the
   event that ended the lost job and from the job ids, which grow as jobs are queued: of the jobs that start,
   end without a start or are removed after the loss, the `open_jobs` with the lowest ids were queued before
   it. A person who sets the status by hand after the failure has decided: older failures hold nothing back any
   more; the time of a loss is compared with that change by the app's clock, like the event itself (the two
   clocks). **Limit:** the app knows a replacement only
   by the same file name and plate – a part printed again from a newly sliced file with another name leaves the
   request `queued` until a person sets it to `done`.

- `open_jobs` (integer ≥ 0): how many **other** machine jobs of the same request are still queued or running in
  the bridge. **The bridge says with it whether a request is complete;** the app never counts jobs itself, since
  a job that has not started is invisible to it. A request with several plates therefore stays `printing`
  between them, turns `done` with the last, and a job started later (a reprint) opens it again.
- `energy`: `null`, or `{ "wh", "cost_eur"?, "eur_per_kwh"? }` (the smart plug, AP-44). `reason`: the bridge's
  failure reason (`print_failed`, `start_timeout`, …), kept as it is. `printed_share`: 0 to 1.
- Back to `queued` means: to the front of the queue, `started_at` and `finished_at` cleared, and a line in the
  history in the language of the owner (“The print failed.”). A request that is `queued` anyway is left alone.
  Whether a failed job re-queues a request at all is one switch: `FAILED_JOB_POLICY` in
  `src/shared/bridgeRules.ts` (`keep`: the status stays and only the line is written; a missing part then keeps
  the request `printing`).
- **A start after the end is late:** the bridge never takes a job out of a final state (a print run again is a new
  job), so a `job_started` that happened before the end the app has of its job – an entry an admin sent again
  after the job had ended – changes nothing: not the request, not the machine job, not its progress. (A start
  that happened after that end is a new print under the same id – a bridge that starts over with an empty
  database counts its jobs from 1 again – and runs the rule as ever.) It is answered `applied`
  with the status unchanged and writes the line “The printer's start of a print arrived after its end: nothing
  changed.”
- **A machine job that never printed takes nothing back:** a `job_failed` or `job_cancelled` of a job the app got
  no `job_started` for (the upload or the start failed, it was cancelled in the bridge's queue) is recorded and
  leaves the request as it is – one that is `done` or waits, and one that is `printing` while other machine jobs
  of it are still open. **But a request does not stay `printing` with nothing printing:** when such a job ends
  with `open_jobs` 0 and the request is `printing`, it goes back to `queued` with the line “A print did not
  start, and nothing else is queued at the printer.” (`keep`: only the line).
- `started_at` / `finished_at` take `occurred_at`, never a time ahead of the app's clock.
- **A job event that arrives late sends no push:** applied as any other (status, times and history must be
  right), but when it arrives more than an hour after its `occurred_at`, the status it sets sends no status push,
  and its history line says so (“The printer reported this only 26 hours later, so no notification went out.”).
  That is the backlog of an outbox after an outage, which nobody wants to hear about as news. The time is judged
  by the app's clock: the offset of the bridge's clock (`X-Bridge-Time`) is added once the app reads that header.
  Notices are judged by their own `expires_at` instead.
- An event that ends a machine job (`job_completed`, `job_failed`, `job_cancelled`) also ends its stored
  progress. A `job_started` clears the progress captured before it: that of another machine job, and the end of
  an earlier run of the same job id (a job run again, or a bridge that counts its jobs anew after it lost its
  database).
- The app marks a request `done` without touching the inventory: only bookings deduct (a person corrects a spool
  by weighing it).

**Notices** – stored, and a push to the admins whose switch for it is on (not to the owner of the request: they
get the status push); no effect on a request. `expires_at` is required; after it the notice is `expired` and sends
nothing – by the app's clock: the offset from `X-Bridge-Time` is added to `expires_at` as to `occurred_at`. `job` may be missing or `null`:

| `type` | `data` |
| --- | --- |
| `print_finished` | `name`? (what was printed, when there is no job) |
| `print_failed` | `reason`: `filament_runout` \| `error` \| `unknown`; `print_error`? (integer); `message`?: `{ "en", "de" }`; `name`? (what was printed, when there is no job). Its code and text also show with the failed machine job (`print_error` in `machine.jobs`) |
| `print_paused` | `cause`: `filament_runout` \| `filament_change` \| `error` \| `user` \| `unknown`; `print_error`? (integer); `message`?: `{ "en", "de" }` (the text of `print_error`, else of the HMS error behind the pause; the push shows it with the code); `runout`? for `filament_runout`: `slot`, `spool` (`{ id, name }` or `null`), `percent`, `layer` – then the push names the slot, the spool and the progress. A `runout` the app cannot read is dropped, the notice is not |
| `hms_error` | `code` (as the printer writes it), `message`?: `{ "en", "de" }` |

**Results** – one per event, each of them final:

| `result` | Meaning |
| --- | --- |
| `applied` | A job event ran its rule; `request` has the status afterwards and whether this event changed it. A repeat gets the same `request` as the first time, `changed` included |
| `recorded` | A notice was stored |
| `ignored` | No effect on the request; `reason`: `request_not_found`, `request_not_3d` (a paper job), `request_closed` or `superseded` (a person set the status after the event happened) |
| `expired` | It arrived after its `expires_at`; not stored |
| `unsupported` | This app does not know the `type`; not stored (a newer bridge may send more types) |

An event of a known type whose fields do not fit makes the whole call a 400, before anything is applied;
`details` names the field (`events.0.data.open_jobs`).

**Push:** a status the events of a call changed sends the usual status push to the owner of the request – one
per request and call, for the status it has in the end, with the line of the history as text; also when the
request is the admin's own, except for the end of a print (`job_completed`) when that admin has `print_finished`
on: the notice tells them, so it rings once. Each push only with the recipient's switch on. A repeat sends none.

### `POST /api/bridge/bookings` – filament used, per spool

Only the bridge deducts filament: after a print one booking per filament the print used – and, when another spool
was put into that filament's slot during the print (a run-out, a swap), one per spool, each with its own `id`, the
part of its span of the print and the same `job_id`, `filament.index` and `slot`. A span the slot had no spool
assigned for comes with `spool_id: null`. The bookings of a print always add up to what the print took.

```bash
curl "${B[@]}" -H "$J" $BASE/api/bridge/bookings -d '{ "bookings": [ {
  "id": "0193e3a2-7c1e-7b3a-9d5e-2f1d3b4c5a6f",
  "job_id": 41, "request_id": 7, "spool_id": 7, "grams": 23.4,
  "occurred_at": "2026-12-18T14:03:00Z", "cause": "completed", "share": 1,
  "filament": { "index": 1, "material": "PETG", "color_hex": "#1A1A1A" },
  "slot": { "ams_id": 0, "tray_id": 2 }
} ] }'
# {"results":[{"id":"0193e3a2-…","result":"booked","duplicate":false,
#              "spool":{"id":7,"remaining_g":906.6},"cost_eur":0.54}]}
```

| Field | |
| --- | --- |
| `job_id` | The bridge's machine job |
| `request_id` | The request, or `null`; the spool is booked either way, also for a request the app does not have |
| `spool_id` | The filament item (`items.id`) that was in the slot over the span booked, or `null` when the slot had no spool assigned then |
| `grams` | More than 0, at most 10,000; rounded to 0.01 g |
| `occurred_at` | When the print ended |
| `cause` | `completed`, `failed` or `cancelled` |
| `share`? | How far the print got (0 to 1; 1 for a completed print): the same for every booking of a print, whatever its span |
| `filament`? | `index`, `material`?, `color_hex`?: which filament of the file; shown where there is no spool |
| `slot`? | `ams_id`, `tray_id`: the slot that fed it – another one than the file's filament was mapped to when the printer went on from there |
| `span`? | The part of the print it covers, for a print whose spool changed or ran out: `from_percent`, `to_percent`, `from_layer`, `to_layer` (`null`: not known) |
| `runout`? | The run-out that ended that part: `occurred_at`, `percent`, `layer`, `waited_seconds`, `went_on_from`, `empty` |

Each booking is one transaction: the booking is stored, the grams come off the spool by the rule of `adjust`
(never below 0, `bruttogewicht_g` follows), and the request gets the sums of its bookings: `filament_used_g`,
`filament_cost_eur`, and `filament_deducted: true` once something was deducted; after that the usage
of the request is not overwritten by hand. **`runout.empty: true`** (a person said at the printer that the spool was
empty) takes what is left after the grams off as well, in the same transaction: the spool has 0 g, `corrected_g`
keeps how much that was, and `grams`, the cost and the request's sums stay what the print took. Unless a person set
the spool's weight after `runout.occurred_at`: then only the grams come off, as with every booking. `empty: false` is a
normal booking; so is `null`, and the question then stays open on the request's page (`machine.usage`). `cost_eur` is the grams at the spool's price per kg on that day; without a price, the typical
price of the material; without that, `null`.

| `result` | Meaning |
| --- | --- |
| `booked` | Stored and taken off the spool; `spool.remaining_g` is what was left after this booking |
| `unassigned` | No spool was named: stored for the request, nothing deducted |
| `spool_missing` | The spool no longer exists, or the id is no filament: stored, nothing deducted |

A booking without a spool shows in the inventory until an admin assigns it to a spool
(`POST /api/admin/inventory/bookings/:id/assign`, above); it is deducted then, once.

### `PUT /api/bridge/requests/:request_id/progress` – the latest progress

```bash
curl "${B[@]}" -X PUT -H "$J" $BASE/api/bridge/requests/7/progress -d '{
  "job_id": 41, "state": "printing", "percent": 42, "layer": 120, "total_layers": 300,
  "remaining_minutes": 95, "expected_end_at": "2026-12-18T15:38:00Z", "captured_at": "2026-12-18T14:03:00Z"
}'
# {"stored":true}
```

All eight fields are required; `percent`, `layer`, `total_layers`, `remaining_minutes` and `expected_end_at` may
be `null` (unknown, never 0). Anything else in the body is dropped: the snapshot carries no camera, no
temperatures, no AMS. The app keeps one snapshot per request and shows it as `machine.progress`
([above](#what-the-printer-reported-machine)).

- A snapshot whose `captured_at` is older than the stored one is not stored: `{"stored":false,"reason":"older"}`.
  A `captured_at` more than 30 s ahead of the app's clock is taken as the time the snapshot arrived (a bridge
  clock that is ahead, then set right, loses one snapshot at most).
- After the end of a machine job was stored, a snapshot that says the same job is still running is not stored
  either (`"reason":"ended"`); a snapshot of another machine job is, and so is one of the same job id once its
  `job_started` has arrived (it clears the stored end).
- 404 when the request does not exist or is a paper job.
- It may arrive before the `job_started` of its machine job; it is stored whatever the status of the request.

### `GET /api/bridge/requests/:request_id/files` – the model files of a request

The bridge slices a request's models itself (AP-60) and fetches a copy of each; the files stay here. Read only.

```bash
curl "${B[@]}" $BASE/api/bridge/requests/7/files
# {"files":[{"id":12,"kind":"model","filename":"bracket.stl","content_type":"model/stl","size":184684,
#            "created_at":"2026-12-18T14:03:00Z"}]}
curl "${B[@]}" -o bracket.stl $BASE/api/bridge/requests/7/files/12
```

- The list holds the request's models that are not deleted, oldest first; photos and documents are not in it. An
  empty list is an answer. `filename` is the name the person uploaded, with its extension; `size` is in bytes.
- `GET …/files/:file_id` answers with the file itself, streamed from storage and never a redirect:
  `Content-Length` is its size, `Content-Type` the stored type, no `Content-Encoding`,
  `Cache-Control: private, no-store, no-transform`.
- 404 when the request does not exist or is a paper job (as for the progress), and for a file that does not
  exist, belongs to another request, is deleted or is no model, or whose object is missing from storage. An id
  that is no positive integer is a 400 (`validation_error`).

---

## OpenAPI

`GET /api/openapi.json` – OpenAPI 3.1 with all routes and schemas, generated from the zod schemas in
`src/shared/`. In the app: More › Administration › API description.

## Straight to the local database (read only)

```bash
npx wrangler d1 execute printqueue --local --command "SELECT id, name, quantity, unit FROM items"
```

Please write through the API. Only there validation, the filament calculation and `updated_at` apply.
