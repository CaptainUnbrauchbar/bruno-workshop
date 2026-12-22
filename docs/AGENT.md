# bruno workshop – instructions for AI agents

You have access to **bruno workshop**, a web app for print jobs on a 3D printer and a paper printer. Through
its HTTP API you act on behalf of the person your API token belongs to:

- **Every token:** submit print jobs, attach files, follow their status and exchange messages with the admin.
  The admin prints the jobs and marks them as done.
- **Token of an admin:** in addition the **workshop inventory** behind the app – small parts (screws, nuts,
  magnets, bearings …), mechanical parts, 3D printing filament and tools (multimeters, wrenches, power tools …):
  search items, change stock, weigh filament spools, create items and locations and move things around.
- **Token of a person allowed to read the inventory:** look up parts, filament spools and/or tools, read-only (see
  “Reading the inventory”).

## Access

| | |
| --- | --- |
| Base URL | `https://print.example.com` – a placeholder: use the address of the instance you were given |
| Sign-in | Header `Authorization: Bearer <TOKEN>` with **every** request |
| Token | starts with `pq_`, is in the environment variable `PQ_TOKEN` |
| Format | JSON (UTF-8), field names in `snake_case`. Requests with a body need `Content-Type: application/json`; uploads send the file itself as the body |
| Full specification | `GET /api/openapi.json` (OpenAPI 3.1, needs the token as well) |

**Handling the token:** it is a password. Never print it, log it, or write it into URLs, files, commits or
messages. Read it only from `PQ_TOKEN` and send it in the `Authorization` header.

The examples use curl in Bash; any HTTP client works the same (in Windows PowerShell write `curl.exe`):

```bash
BASE=https://print.example.com
AUTH="Authorization: Bearer $PQ_TOKEN"
J="Content-Type: application/json"
```

### Check the access

```bash
curl -s -H "$AUTH" $BASE/api/auth/me
# {"authenticated":true,"user":{"id":2,"name":"Max","role":"user","permissions":["jobs.3d","jobs.paper","queue.position","camera.own","api_tokens"]},
#  "setup_required":false,"language":"de","default_language":"en"}
```

- `authenticated: false` means: the token is invalid or revoked, or the account is deactivated. Stop and tell the
  person – do not keep trying. They create a new token in the app (More › For scripts and AI agents). The same
  answer, and `403 forbidden` on every other path, means you were given a token of the kind “Printer bridge”: it
  belongs to the bridge at the printer, not to you. Ask for a personal token.
- `user.role` tells what you may do: `user` = the jobs of this person only. `admin` = also everything under
  `/api/admin/…`, including the inventory. With the token of a `user` those paths answer `403 forbidden`; that is
  not an error to retry.
- `user.permissions` adds to the role of a `user`: `jobs.3d` / `jobs.paper` = may submit jobs for that printer
  (without it `POST /api/jobs` answers `403 forbidden`: do not retry, tell the person). `queue.position` = the
  jobs carry `queue_position`; without it the field is always `null`. `inventory.part` / `inventory.filament` /
  `inventory.tool` = may read the items of that kind under `/api/inventory/…` (read-only). The camera permissions
  (`camera.own`, `camera.always`) never apply to a token. `api_tokens` only says that the person may create
  tokens. If the admin takes that permission away, your token is deleted and answers 401.

## Important rules

For everything:

1. **No duplicates.** `POST` is not idempotent. After a timeout or network error first look whether the job or
   item was created before you try again.
2. **Query sparingly.** Ask for the status of a job every 60 seconds at most, better less often (the app itself
   refreshes every 30 seconds). For an overview of the inventory load `GET /api/admin/inventory/items` once and
   filter yourself instead of many single requests.
3. **Not reachable with a token:** managing tokens, changing the PIN and changing the language
   (`/api/tokens`, `POST /api/auth/pin`, `PATCH /api/auth/me`), the printer's camera (`/api/camera/…`) and
   slicing (`/api/slicing/…`) answer `403 forbidden`. The person has to do that in the app.
4. **`/api/bridge/…` is not yours.** Those paths take the reports of the printer bridge (print started, finished,
   failed; filament used; progress) and serve it the model files it slices. Never call them, also not with an
   admin token: an event you send would set the status of a job and a booking would take filament off a spool as
   if the printer had done it.

For jobs:

5. **Your jobs have lower priority.** Everything submitted with an API token stands behind the jobs people
   submit directly in the app (`via_api: true`). New jobs from the app line up **in front of** yours, so your
   `queue_position` can move back. That is intended, not an error.
6. **Write in the language of the person.** The admin reads title, description and messages.
   `GET /api/auth/me` names the language of the account (`language`; `null` = `default_language` of the
   instance). Write in that language unless the person says otherwise.
7. **Change only while the job is waiting.** As soon as it is printing, content and files are fixed. Send wishes
   after that as a message.

For the inventory (admin tokens):

8. **Change quantities with `adjust` and `weigh`**, never with `PATCH quantity`. Only there the server computes
   atomically and keeps the gross weight of filament consistent. The filament a print used is taken off its
   spools by the printer bridge itself: do not `adjust` a spool for a print whose job shows `filament_deducted:
   true`. `PATCH /api/admin/jobs/:id` with `filament` only records spool, grams and cost; `filament.deduct` is
   deprecated and ignored.
9. **`PATCH` replaces `attributes` as a whole.** Read the item first, change the object, then send the complete
   object back. Otherwise all other attributes are lost. Only the spool fields (rule 14) and the gross weight
   `bruttogewicht_g` of a filament keep their stored value when you leave them out – and you should leave them
   out: a gross weight you send back from your read undoes any usage booked or weighing done since then. To change
   the weight, use `weigh` (rule 8). A 409 without a field in `details` means the item was written at the same
   moment twice in a row: read it again and send your change once more.
10. **Ask before deleting.** `DELETE` on items, locations and categories cannot be undone. Delete only when the
    person explicitly wants it, and name the name and ID first.
11. **Never import on your own.** `POST /api/admin/inventory/import` replaces the whole inventory with the
    content of a file. Use it only when the person explicitly asks to restore a backup. The same goes for
    `POST /api/admin/bridge-records/import`, which adds the printer's records of a backup.
12. **Write in the language of the data.** Names, notes and categories stay as the person entered them; look at
    existing items and write new ones the same way (in a German inventory numbers in names with a comma,
    `1,75 mm`). The built-in fallback categories are always called `Sonstiges` (parts) and `Werkzeug` (tools) in the
    API, even though the app shows them as “Other” and “Tools” in English. Attribute keys: lower case, no umlauts, snake_case, the unit as a suffix (`laenge_mm`,
    `kraft_kg`, `temp_duese`).
13. **Temperatures are ranges.** `temp_duese` (nozzle) and `temp_bett` (bed) of a filament are text ranges:
    `"230–250"` (en dash) or `"240"` for a single value, in °C. A plain number or `230-250` is accepted and
    written back in this form; split at the en dash for min and max.
14. **Spool fields are for the printer's bridge.** `nfc_uid`, `bambu_tray_uuid` and `tray_info_idx` of a filament
    tie it to its NFC tag and to the AMS; the bridge writes them when it links a spool at its touch panel. Never
    invent or move them; set them only with a value the person gives you. Leave them out of the `attributes` you
    send back (rule 9): left out, the server keeps the stored value, also one the bridge wrote after you read the
    item. `null` removes one – only when the person asks for it. To set or remove only spool fields, use
    `PATCH $INV/items/:id/spool-fields` (`{ "nfc_uid": "04A1B2C3D4E5F6" }`): it leaves every other attribute
    alone. A 409 `conflict` means the value belongs to another item: tell the person which one instead of trying again. If you read
    the item first, add `"if_current": { "nfc_uid": null }` (what you read; `null` = empty): then a 409
    `precondition_failed` says someone else changed the field in the meantime (`error.current` has the stored value):
    read again and ask the person.

---

## Jobs

### Submit a job

```bash
curl -s -H "$AUTH" -H "$J" $BASE/api/jobs -d '{
  "printer": "3d",
  "title": "Mount for a bike light",
  "description": "For a 25 mm handlebar. Has to hold outdoors, please print it sturdy.",
  "links": [{ "url": "https://www.printables.com/model/12345", "label": "Model" }],
  "quantity": 2,
  "material": "PETG",
  "color": "Black",
  "needed_by": "2026-12-20"
}'
```

Answer `201` with the complete job. Remember `id`, `queue_position` and `status`.

| Field | Required | Rules |
| --- | --- | --- |
| `printer` | yes | `"3d"` or `"paper"` |
| `title` | yes | 1–120 characters, short and unambiguous |
| `description` | yes | 1–5000 characters: what, what for, dimensions, anything special |
| `links` | no | up to 10 × `{ "url": "https://…", "label": "…" \| null }`, http/https only |
| `quantity` | no | 1–999, default 1 |
| `needed_by` | no | wanted-by date `YYYY-MM-DD` |
| **3D only** | | |
| `material` | no | up to 50 characters, e.g. `PLA`, `PETG`, `TPU`, `ASA`, `ABS`, `PA`, `PC`. `"undecided"` = the admin chooses, `"any"` = doesn't matter |
| `color` | no | up to 50 characters, e.g. `Black`; `"any"` = doesn't matter |
| `spool_id`, `color_hex` | no | a spool from the stock, see “Filament” |
| **paper only** | | |
| `paper_size` | no | up to 30 characters, e.g. `A4`, `A3`, `A5`, `Photo 10×15` |
| `color_mode` | no | `"bw"` (black and white) or `"color"` |
| `duplex` | no | `true` = double-sided |

Fields of the other printer are ignored. At most **20 waiting jobs** per person.

### Attach files

After creating the job, while it is waiting. The body is the file itself (no multipart), `Content-Length` is
required (curl `--data-binary` sets it). The file type follows from the extension in `name`.

```bash
curl -s -H "$AUTH" -X PUT -H "Content-Type: application/octet-stream" --data-binary @mount.stl \
  "$BASE/api/jobs/42/files?kind=model&name=mount.stl"
```

| `kind` | Extensions | Size | Note |
| --- | --- | --- | --- |
| `model` | `.stl`, `.3mf`, `.obj`, `.step`, `.stp` | ≤ 50 MB | 3D models (STEP without a preview) |
| `image` | `.webp`, `.jpg` | ≤ 1 MB | Photos: scale them down yourself first (e.g. 1600 px, WebP/JPEG) |
| `document` | `.pdf` | ≤ 25 MB | e.g. for paper jobs |

At most 20 files per job. Optional for models: `volume_cm3` (solid volume in cm³) and `size_x`, `size_y`,
`size_z` (dimensions in mm) as further query parameters; with them the app estimates the filament needed.

Remove a file: `DELETE /api/jobs/42/files/<fileId>`.

### Follow the status

```bash
curl -s -H "$AUTH" $BASE/api/jobs        # all own jobs + the length of both queues
curl -s -H "$AUTH" $BASE/api/jobs/42     # one job
```

`GET /api/jobs` delivers `{ "jobs": [...], "queues": { "3d": { "waiting", "printing" }, "paper": {...} } }` –
always the jobs of the token's person, also for an admin.

| `status` | Meaning | `queue_position` |
| --- | --- | --- |
| `queued` | Waiting in the queue | place (1 = next; `null` without the permission `queue.position`) |
| `printing` | Being printed right now | `null` |
| `done` | Done, ready for pickup | `null` |
| `picked_up` | Picked up (final) | `null` |
| `rejected` | Rejected (final), the reason is in the history | `null` |

Other useful fields: `unread_count` (new messages from the admin), `files`, `filament_used_g` and
`filament_cost_eur` (after it was marked as done, or as the printer booked them), `via_api`.

**The status can change by itself.** When the admin prints a job through the printer's own queue, the printer
bridge reports it: the job turns `printing` when its print starts and `done` when it finishes; a failed or
cancelled print brings it back to `queued` with a line in the history that says why, and so does a job of
several parts as long as a part that failed has not been printed again. Those entries of the history have
`user_name: null`. A status the admin set by hand stands: reports of what happened before it change nothing.

**Live progress of a 3D print:** `GET /api/jobs/42` (one job, not the list) carries `machine`:

```json
"machine": {
  "progress": { "job_id": 41, "state": "printing", "percent": 42, "layer": 120, "total_layers": 300,
                "remaining_minutes": 95, "expected_end_at": "2026-12-18T15:38:00Z",
                "captured_at": "2026-12-18T14:03:00Z", "received_at": "2026-12-18T14:03:01Z", "stale": false },
  "jobs": [ … ], "usage": [ … ], "totals": { "grams": 23.4, "filament_cost_eur": 0.54, … }
}
```

- `progress` is `null` when the printer reports nothing for this job (it is not printing through the bridge).
  `state`: `preparing`, `printing`, `paused`, or the end: `finished`, `failed`, `cancelled`. A value the printer
  did not tell is `null`.
- **`stale: true`: do not quote the numbers.** The app got no fresh values for more than two minutes; say that the
  progress is unknown right now.
- `usage` lists the filament the print took, per spool (`spool_name`, `spool_code`, `grams`, `cost_eur`; `span` which
  part of the print, `runout` when the filament ran out there); `jobs` the prints on
  the machine that belong to the job (a job with several plates has several).
- **To follow a print, ask `GET /api/jobs/42/progress`**, not the whole job: it carries `status`, the same
  `progress`, `age_seconds` (how old the snapshot was when you got the answer; it is a fact for 120 seconds),
  `plate`, `plates_done` and `revision`. Read the job itself again only when `revision` changed. While `state`
  is `paused`, do not quote a time left or an end: the print waits at the printer.
- The progress changes every 30 seconds at most. Rule 2 stands: ask once a minute at most.

### Messages (history)

Every job has a history with messages and status changes (a rejection is there with its reason).

```bash
curl -s -H "$AUTH" $BASE/api/jobs/42/events                    # oldest first
curl -s -H "$AUTH" -H "$J" -d '{"body":"Grey is fine too if black is empty."}' $BASE/api/jobs/42/comments
curl -s -H "$AUTH" -H "$J" -d '{"last_event_id":17}' $BASE/api/jobs/42/read      # mark as read
```

Messages up to 2000 characters, possible in every status. The admin gets a push notification. Delete your own
message: `DELETE /api/jobs/42/comments/<eventId>`.

### Change and withdraw

Only while `status` is `queued`:

```bash
curl -s -H "$AUTH" -X PATCH -H "$J" -d '{"quantity":3}' $BASE/api/jobs/42
curl -s -H "$AUTH" -X DELETE $BASE/api/jobs/42                   # withdraw, answer 204
```

With `PATCH` only the fields sent change; `links` is replaced as a whole. Changing the printer puts the job into
the other queue anew (as an API job at the end).

### Filament (optional)

```bash
curl -s -H "$AUTH" $BASE/api/filaments
```

Delivers `{ "connected", "error", "spools": [...] }`: the spools of the inventory with filament left, per spool
among others `id`, `material`, `color_name`, `color_hex`, `manufacturer`, `remaining_g`, `price_per_kg`. To ask
for an existing spool, send `spool_id`, `material`, `color` (= `color_name`) and `color_hex` of the spool when
submitting. With `connected: false` (no filament in the inventory) give `material` and `color` freely.

### Jobs with an admin token

`GET /api/admin/jobs` lists the jobs of all people. Setting a status, moving jobs in the queue and managing
accounts are the admin's work in the app – do them only when the person explicitly asks; the calls are in the
OpenAPI description.

---

## Inventory (admin tokens only)

All paths start with `/api/admin/inventory`:

```bash
INV=$BASE/api/admin/inventory
```

### The data in brief

An item (`Item`):

```json
{
  "id": 7, "item_type": "filament", "name": "PETG Matte Black", "category": "Filament",
  "location_id": 3, "location_path": "Filament dry box",
  "quantity": 930, "min_quantity": 200, "stock_level": null, "unit": "g", "is_low": false,
  "price": 22.99, "image_key": null, "notes": null,
  "attributes": { "material": "PETG Matte", "hersteller": "Bambu Lab", "farbe_name": "Black",
                  "farbe_hex": "#1A1A1A", "durchmesser_mm": 1.75, "nenngewicht_g": 1000,
                  "leergewicht_g": 250, "bruttogewicht_g": 1180,
                  "bambu_tray_uuid": "A1B2C3D4E5F60718293A4B5C6D7E8F90" },
  "created_at": "2026-12-11T03:00:25Z", "updated_at": "2026-12-12T18:14:42Z", "filament_id": "GFG99"
}
```

| Field | Meaning |
| --- | --- |
| `item_type` | `part`, `filament` (a spool) or `tool` |
| `quantity` | Stock in `unit`. For filament: **net weight left in g** (without the spool) |
| `min_quantity` | Minimum stock, `null` = none |
| `stock_level` | `null` = counted. Otherwise estimated: `low` / `medium` / `high`, parts only; `quantity` has no meaning then |
| `is_low` | “Running low”: estimated `low`, or counted with `quantity <= min_quantity` |
| `price` | Euros, `null` = unknown. A part or tool: per unit. Filament: the whole spool (relative to `nenngewicht_g`) |
| `category` | Name of a category. It defines the usual attribute keys (`GET $INV/categories`) |
| `attributes` | A flat object, values `string`, `number` or `boolean`, at most 50 |
| `location_path` | Path of the location, e.g. `Workshop shelf › Screw assortment box` |
| `filament_id` | Read-only. Filament: the Bambu filament ID for the printer – `tray_info_idx` when set, otherwise derived from `material` (`PLA` → `GFL99`, `PCTG` → `GFG97`, `PETG-CF` → `GFG98`); `null` for parts and tools |
| `slicer_preset` | Read-only. Filament: the OrcaSlicer filament preset of its category (`slicer_preset` of the category, one per filament type); `null` when the category has none, and for parts and tools |

The attribute keys are German: `hersteller` = manufacturer, `farbe_name` / `farbe_hex` = colour name / colour
value, `zusatz` = variant, `nenngewicht_g` = nominal weight (filament as bought), `leergewicht_g` = weight of the
empty spool, `bruttogewicht_g` = gross weight (spool with filament).

**Spool fields of a filament** (all optional): `nfc_uid` = UID of the spool's NFC tag, stored as upper-case hex
without separators (`04:a1:…` → `04A1B2C3D4E5F6`, 4, 7 or 10 bytes); `bambu_tray_uuid` = spool ID of an original
Bambu spool as the AMS reports it (32 hex digits); `tray_info_idx` = Bambu filament ID set by hand or by the
bridge (`GFL99`). The server normalises them; invalid values are a 400. `nfc_uid` and `bambu_tray_uuid` are
unique: a value another item holds is a 409 that names that item. Only filament can have them. A `PATCH` that
leaves one out keeps its stored value; `null` removes it (rule 14).

**OrcaSlicer preset of a filament type:** a filament category can hold one filament type (for example all spools
of one third-party PLA); its `slicer_preset` is the name of the person's OrcaSlicer filament preset for them, set
with `PATCH $INV/categories/:id { "slicer_preset": "…" }` (exactly as OrcaSlicer names it; `null` removes it).
Set it only with the name the person gives you; never guess a preset name.

**Filament:** fill level = `quantity / nenngewicht_g`. The name follows the rule `Material [variant] Colour`
from `material`, `zusatz` and `farbe_name`: “PLA Basic Weiß”, “PLA Matte Schwarz”. “Matte” belongs to the
material (`"material": "PLA Matte"`), product lines such as Basic, Texture or Lite to `zusatz`. Names that differ
are deliberate exceptions – do not rename them.

**Locations** form a tree (shelf › box › compartment): `id`, `name`, `parent_id`, `path`, `item_count`,
`child_count`.

**IDs** are never reused. QR labels contain `<address>/item/<id>` or `<address>/location/<id>`: if you get such a
link, the number at the end is the ID.

### Find an item

```bash
curl -s -H "$AUTH" "$INV/items?q=m3%20senkkopf"
```

Every word in `q` must occur, in the name, the category, the notes, the path of the location or an attribute
value. Case does not matter, `×` = `x`, `1,75` = `1.75`. Further filters: `type=part|filament|tool`,
`category=Schrauben`, `location_id=2` (directly at this location only), `low=1`. Answer: `{ "items": [...] }`,
sorted by name, then ID. Several matches: ask the person which item is meant instead of guessing. Pages:
`limit` (1–500) and `offset`; raise `offset` by `limit` until a page has fewer items. Without `limit`: all.

The spool of an NFC tag or of a Bambu spool (normalised like the stored form; 404 when no item has it):

```bash
curl -s -H "$AUTH" "$INV/items/lookup?nfc_uid=04:A1:B2:C3:D4:E5:F6"
curl -s -H "$AUTH" "$INV/items/lookup?bambu_tray_uuid=A1B2C3D4E5F60718293A4B5C6D7E8F90"
```

### Take out or restock (counted items)

```bash
curl -s -H "$AUTH" -H "$J" -X POST $INV/items/1/adjust -d '{ "delta": -5 }'   # 5 taken out
curl -s -H "$AUTH" -H "$J" -X POST $INV/items/1/adjust -d '{ "delta": 100 }'  # 100 bought
```

Answer: the item with the new `quantity`. The quantity never becomes negative. With estimated stock
(`stock_level` set) the answer is 400. Then set the level instead:

```bash
curl -s -H "$AUTH" -H "$J" -X PATCH $INV/items/4 -d '{ "stock_level": "low" }'
curl -s -H "$AUTH" -H "$J" -X PATCH $INV/items/4 -d '{ "stock_level": null, "quantity": 180 }'  # count again
```

### Weigh a filament spool

The person weighs the spool with its reel and tells you the gross weight:

```bash
curl -s -H "$AUTH" -H "$J" -X POST $INV/items/7/weigh -d '{ "bruttogewicht_g": 812 }'
# → quantity = 812 − leergewicht_g
```

It only works for filament with a stored `leergewicht_g`, otherwise 400. Usage in grams (“the print took 43 g”)
is booked with `adjust` and `{ "delta": -43 }`.

### What prints took from a spool

The printer bridge books what each print used. `GET $INV/items/7/usage` lists those bookings of spool 7 (newest
first, with request, file, grams and the weight before and after); weighings and corrections by hand are not in
it. When the filament ran out during a print, the job (`GET /api/jobs/42`, `machine.usage`) says so with `runout`;
`left_g` in it means the question “was the spool empty?” is still open. Answer it only with what the person says
(`PUT $INV/bookings/<id>/runout` with `{ "empty": true }`, which sets the spool to 0 g, or `false`); it works once, a
409 means it is answered, and `weight_changed: true` in the answer means the spool kept its weight, because a person set
it after the filament ran out. `GET $INV/bookings/open` lists the bookings that deducted nothing because the slot had no spool or the spool
is gone (`GET $INV/bookings/open/count` only counts them). Assigning one (`POST $INV/bookings/<id>/assign` with
`{ "spool_id": 7 }`) takes its grams off that spool: do it only when the person names the spool, and never `adjust`
the same grams as well. If the spool was weighed after the print (`weighed_at` of its usage later than the
booking's `occurred_at`), ask first and send `"deduct": false` when the weighing already holds those grams. A 409
means it has its spool already.

### What is running low? (shopping list)

```bash
curl -s -H "$AUTH" "$INV/items?low=1"
```

### What is where?

```bash
curl -s -H "$AUTH" $INV/locations                         # all locations, in tree order
curl -s -H "$AUTH" "$INV/locations/1?recursive=1"         # a location with its sub-locations and all items in it
```

### Create a new part

First look whether the item exists already (search), and which fields its category has:

```bash
curl -s -H "$AUTH" $INV/categories    # { "categories": [{ "name", "unit", "estimate", "fields": [{ "key", ... }] }] }
curl -s -H "$AUTH" -H "$J" -X POST $INV/items -d '{
  "name": "Sechskantmutter M3",
  "category": "Muttern",
  "location_id": 2,
  "quantity": 100,
  "min_quantity": 20,
  "price": 0.04,
  "attributes": { "gewinde": "M3", "form": "Sechskant", "material": "Edelstahl A2" }
}'
```

Answer `201` with the item. Only `name` is required. Defaults: `item_type` `part`, category `Sonstiges`,
`quantity` 0, the unit of the category (otherwise `pcs` or `Stk`, by the language of the request). Use the keys
from `fields` of the category and the spelling of existing values (`select` fields have `options`). An unknown
category is created without fields, so prefer an existing one. Small parts nobody counts: `"stock_level":
"medium"` instead of `quantity`.

### Create a new filament spool

Without `name` the server builds it from material, variant and colour:

```bash
curl -s -H "$AUTH" -H "$J" -X POST $INV/items -d '{
  "item_type": "filament",
  "category": "Filament",
  "location_id": 3,
  "min_quantity": 200,
  "price": 19.99,
  "attributes": { "material": "PLA", "zusatz": "Basic", "farbe_name": "Weiß", "farbe_hex": "#FFFFFF",
                  "hersteller": "Bambu Lab", "durchmesser_mm": 1.75,
                  "nenngewicht_g": 1000, "leergewicht_g": 250, "bruttogewicht_g": 1250 }
}'
# → name "PLA Basic Weiß", quantity 1000, unit "g"
```

With `leergewicht_g` and `bruttogewicht_g` the server computes `quantity` itself. Empty weight unknown: leave it
out and give `quantity` (net, in g). `nenngewicht_g` is the amount as bought (1000, 750, 800 …). A spool with
filament left is offered in the job form.

### Create a new tool

```bash
curl -s -H "$AUTH" -H "$J" -X POST $INV/items -d '{
  "item_type": "tool",
  "name": "Fluke 117 Multimeter",
  "category": "Messwerkzeug",
  "location_id": 1,
  "quantity": 1,
  "attributes": { "art": "Multimeter", "hersteller": "Fluke", "modell": "117", "zustand": "Gut" }
}'
```

Without `category` the server uses `Werkzeug`. Tools are always counted (`stock_level` is ignored).

### Change or move an item

```bash
curl -s -H "$AUTH" -H "$J" -X PATCH $INV/items/1 -d '{ "location_id": 5, "notes": "Compartment B2" }'
```

Only the fields sent change; `null` deletes `location_id`, `min_quantity`, `price` or `notes`. For attributes
(rule 9): first `GET $INV/items/1`, then send the whole `attributes` object with the change, but without the spool
fields and without `bruttogewicht_g` (they stay as stored, rules 9 and 14).

### Create a location

```bash
curl -s -H "$AUTH" -H "$J" -X POST $INV/locations -d '{ "name": "Kiste Elektronik", "parent_id": 1 }'
```

`PATCH $INV/locations/:id` renames or moves (`parent_id`). A location can only be deleted when it is empty
(otherwise 409).

### Photo

```bash
curl -s -H "$AUTH" -X PUT -H "Content-Type: image/webp" --data-binary @photo.webp $INV/items/1/image
```

Raw body, `image/webp` or `image/jpeg`, at most 300 KB (scale it down to about 800 px width first). It replaces a
photo that was there. Fetch it: `GET $INV/images/<image_key>`.

### Backup

`GET /api/admin/export` delivers everything as JSON (users without PINs, jobs, history, the inventory under
`inventory`, and under `bridge` what the printer reported: its events, machine jobs and filament bookings).
`POST /api/admin/backups` stores a backup right away; every Sunday that happens automatically anyway.

---

## Errors

Every error has the same form. Evaluate `code`; `message` is for people. It comes in the language of
`Accept-Language` (`en` or `de`), without the header in the default language of the instance. For messages to a
German-speaking person send `-H "Accept-Language: de"`:

```json
{ "error": { "code": "validation_error", "message": "Invalid input – title: …",
             "details": [{ "path": "title", "message": "…" }] } }
```

| HTTP | `code` | What to do |
| --- | --- | --- |
| 400 | `validation_error` | Correct the input, `details` names the field. Do not repeat it unchanged |
| 401 | `unauthorized` | Token invalid or revoked → stop and tell the person |
| 403 | `forbidden` | Not possible with this token (admin paths with a user's token, `/api/inventory/` without a permission, a job for a printer without its permission `jobs.3d` / `jobs.paper`; tokens, PIN, language; `/api/bridge/…`; everything with a bridge token) or the job is already printing → do not repeat; send a message if needed |
| 404 | `not_found` | Wrong ID, deleted, or a job of somebody else: search again |
| 409 | `conflict` | e.g. location not empty, category name taken, filament already taken off, NFC UID or Bambu spool ID of another item (the message names it): explain it to the person |
| 409 | `precondition_failed` | A write with `if_current` found the field changed since you read it; nothing was written, `error.current` has the stored values → read again, do not retry blindly |
| 411 / 413 / 415 | `validation_error` | Upload: `Content-Length` missing, file too large, wrong type |
| 429 | `rate_limited` | Wait for the value of `Retry-After` (seconds) |
| 500 | `internal` | Try once more later, otherwise report it |

## Reading the inventory (permission `inventory.part` / `inventory.filament` / `inventory.tool`)

With the token of a person an admin allowed to read the inventory (admins too):

```bash
curl -s -H "$AUTH" "$BASE/api/inventory/items?q=m3"        # same filters as the admin list
curl -s -H "$AUTH" $BASE/api/inventory/items/7
curl -s -H "$AUTH" $BASE/api/inventory/categories
```

Only items of the kinds the person may read come back; another item is 404. Nothing can be changed there, and
everything under `/api/admin/inventory/` stays `403 forbidden`: tell the person instead of trying.

## The flow in brief

Submitting a job:

1. `GET /api/auth/me` – check the access.
2. Optionally `GET /api/filaments` – choose a spool.
3. `POST /api/jobs` – create the job, remember its `id`.
4. `PUT /api/jobs/{id}/files?kind=…&name=…` – attach files.
5. Tell the person `id`, status and place. Mention that as an API job the place can move back.
6. Later `GET /api/jobs/{id}` and with `unread_count > 0` `GET /api/jobs/{id}/events` – answer questions of the
   admin with `POST /api/jobs/{id}/comments`.

Working in the inventory (admin token):

1. `GET /api/auth/me` – check that `user.role` is `admin`.
2. Search first (`GET …/items?q=…`), then act on the ID you found. People name things by their `code`
   (`T042` parts and tools, `F007` filament, `O013` locations, printed on the labels): `?q=T042` finds it, and the
   `id` of the result is what the other calls take.
3. Quantities through `adjust` / `weigh`, everything else through `PATCH`; ask before every `DELETE`.

## More

Which push notifications the person of your token gets is theirs to choose: `GET /api/push/preferences` lists the
switches (`request_printing`, `request_done`, `request_other`, for admins also `print_finished`, `print_failed`, `print_paused`,
`hms_error`); change one only when they ask you to, with `PATCH /api/push/preferences` and `{"request_done": false}`.

`GET /api/openapi.json` describes all routes with their schemas. In the project `docs/API.md` explains every
route with examples.
