// API texts, English (the source; de.ts must have the same shape). The Worker bundles all languages (errors,
// validation, push), the client loads only the active one (names of statuses and printers). No DOM or Workers APIs.

import { formatBytes } from '../../format';
import type { CategoryIssue } from '../../inventory/categories';
import { MAX_CATEGORY_FIELDS, MAX_SUMMARY_KEYS } from '../../inventory/categories';
import { IMAGE_MAX_BYTES } from '../../inventory/images';
import {
  CATEGORY_NAME_MAX_LENGTH,
  MAX_ATTRIBUTES,
  NAME_MAX_LENGTH,
  SLICER_PRESET_MAX_LENGTH,
} from '../../inventory/limits';
import { RANGE_MAX_VALUE } from '../../inventory/range';
import {
  ADMIN_PIN_MIN,
  MAX_COMMENT_LENGTH,
  MAX_FILES_PER_JOB,
  MAX_LINKS,
  MAX_QUANTITY,
  MAX_QUEUED_PER_USER,
  PIN_MAX,
  PIN_MIN,
  USER_NAME_MAX,
} from '../../jobs';

const plural = (n: number, one: string, other: string) => `${n} ${n === 1 ? one : other}`;

export const en = {
  /** Statuses of the jobs. */
  status: {
    queued: 'Waiting',
    printing: 'Printing',
    done: 'Ready',
    picked_up: 'Picked up',
    rejected: 'Rejected',
  },
  printer: { '3d': '3D print', paper: 'Paper print' },
  colorMode: { bw: 'Black & white', color: 'Colour' },
  fileKind: { model: '3D model', image: 'Photo', document: 'PDF' },

  /** Own messages of the zod schemas (keys in schemas.ts). */
  validation: {
    name_empty: 'Name must not be empty',
    name_too_long: `Name is too long (max. ${USER_NAME_MAX} characters)`,
    pin_too_short: `PIN needs at least ${PIN_MIN} characters`,
    pin_too_long: `PIN is too long (max. ${PIN_MAX} characters)`,
    pin_whitespace: 'PIN must not contain spaces',
    admin_pin_too_short: `Admins need a PIN or password of at least ${ADMIN_PIN_MIN} characters`,
    login_name_required: 'Please enter your name',
    login_pin_required: 'Please enter your PIN',
    current_pin_required: 'Please enter your current PIN',
    link_protocol: 'Only links starting with http:// or https://',
    link_too_long: 'Link is too long',
    date_format: 'Date in the format YYYY-MM-DD',
    date_invalid: 'Invalid date',
    color_hex_format: 'Colour value in the format #RRGGBB',
    title_empty: 'Title must not be empty',
    title_too_long: 'Title is too long (max. 120 characters)',
    description_empty: 'Please describe what should be printed',
    description_too_long: 'Description is too long (max. 5000 characters)',
    links_too_many: `At most ${MAX_LINKS} links`,
    quantity_integer: 'Quantity must be a whole number',
    quantity_too_small: 'At least 1',
    quantity_too_large: `At most ${MAX_QUANTITY}`,
    comment_empty: 'Message must not be empty',
    comment_too_long: `Message is too long (max. ${MAX_COMMENT_LENGTH} characters)`,
    grams_negative: 'Must not be negative',
    grams_too_large: 'More than 10 kg? Please check.',
    token_name_empty: 'Please enter a name',
    token_name_too_long: 'Name is too long (max. 60 characters)',
    language_invalid: 'Unknown language',
    push_preferences_empty: 'Name at least one switch to change',
  },

  errors: {
    invalidInput: (summary: string) => `Invalid input – ${summary}`,
    moreIssues: (count: number) => `and ${count} more ${count === 1 ? 'problem' : 'problems'}`,
    unknownPath: (method: string, path: string) => `Unknown API path: ${method} ${path}`,
    invalidJson: 'The request body is not valid JSON.',
    unsupportedContentType: 'Unsupported Content-Type. Expected application/json.',
    csrf: 'Request from a foreign origin rejected (CSRF protection).',
    requestFailed: 'The request failed.',
    internal: 'Internal error. Details are in the worker log.',

    // Sign-in
    loginRequired: 'Please sign in.',
    invalidToken: 'Invalid or revoked API token.',
    sessionOnly: 'This only works when signed in to the app, not with an API token.',
    adminOnly: 'This area is for admins only.',
    tokensNotAllowed: 'Your account may not use API tokens. An admin can allow it under Users.',
    inventoryNotAllowed: 'Your account may not see the inventory. An admin can allow it under Users.',
    accountDisabled: 'Your account is deactivated. Please contact the admin.',
    wrongNameOrPin: 'Wrong name or PIN.',
    currentPinWrong: 'The current PIN is wrong.',
    samePin: 'The new PIN is the same as the current one.',
    adminPinRequired: `Admins need a PIN or password of at least ${ADMIN_PIN_MIN} characters. Set a new one together with the admin role.`,
    attemptsLeft: (n: number) => `${plural(n, 'attempt', 'attempts')} left.`,
    tooManyAttempts: (wait: string) => `Too many failed attempts. Try again in ${wait}.`,
    wait: (seconds: number) => {
      const minutes = Math.ceil(seconds / 60);
      return minutes >= 90
        ? plural(Math.round(minutes / 60), 'hour', 'hours')
        : plural(minutes, 'minute', 'minutes');
    },

    // Jobs
    jobNotFound: (id: number) => `Job #${id} was not found.`,
    jobNotEditable:
      'The job is no longer waiting and can no longer be changed. Message the admin if something should change.',
    requestNotAllowed: (printer: string) =>
      `Your account may not request this kind of print (${printer}). An admin can allow it under Users.`,
    jobPrinting: 'The job is being printed right now and can no longer be withdrawn.',
    jobArchived:
      'The job has already been handled and stays in the archive. Only waiting jobs can be withdrawn.',
    tooManyQueued: `You already have ${MAX_QUEUED_PER_USER} waiting jobs. Wait until some are printed or withdraw some.`,
    moveQueuedOnly: 'Only waiting jobs can be moved.',
    filamentOnly3d: 'Filament usage only exists for 3D jobs.',
    eventNotFound: (id: number) => `Entry #${id} was not found.`,
    commentNotFound: (id: number) => `Message #${id} was not found.`,
    ownCommentsOnly: 'You can only delete your own messages.',

    // Files
    fileNotFound: 'File was not found.',
    fileNotInJob: (fileId: number, jobId: number) => `File #${fileId} does not belong to job #${jobId}.`,
    fileDeleted: 'The file was deleted (retention period over or by hand). The job stays in the archive.',
    tooManyFiles: `At most ${MAX_FILES_PER_JOB} files per job.`,
    fileTypeNotAllowed: (kind: string, extensions: string) => `Allowed for ${kind}: ${extensions}.`,
    contentLengthMissing: 'Content-Length is missing – the file size must be known in advance.',
    fileTooLarge: (maxBytes: number) => `The file is larger than ${formatBytes(maxBytes, 'en')}.`,
    fileEmpty: 'The file is empty.',
    bodyEmpty: 'The body is empty – the file is expected.',
    fileInvalid: (type: string) => `The file is not a valid ${type}.`,
    openJobFiles: 'Files of open jobs are still needed. Mark the job as done or reject it first.',
    backupNotFound: (name: string) => `Backup “${name}” was not found.`,

    // Users and tokens
    userNotFound: (id: number) => `User #${id} was not found.`,
    nameTaken: (name: string) => `The name “${name}” already exists.`,
    cannotRemoveOwnAdmin: 'You cannot remove your own admin rights.',
    needOneAdmin: 'There must be at least one active admin.',
    cannotDeactivateSelf: 'You cannot deactivate yourself.',
    cannotDeleteSelf: 'You cannot delete yourself.',
    tooManyTokens: (max: number) => `At most ${max} tokens. Delete an old one first.`,
    tokenNotFound: (id: number) => `Token #${id} was not found.`,
    bridgeTokenAdminOnly: 'Only admins can create a token for the printer bridge.',
    bridgeTokenScope:
      'This is a token of the printer bridge. It reaches /api/bridge/ and, of the inventory, the filament spools ' +
      'only: read them, create one, write the tag fields of one.',
    bridgeSpoolCategory: (name: string) =>
      `“${name}” is no filament category of the inventory. The printer bridge creates spools in an existing ` +
      'filament category only.',
    bridgeOnly:
      'This path is for the printer bridge. Call it with a bridge token or with the API token of an admin.',
    bridgeIdMissing:
      'Every event and every booking needs an id (a UUID): `id`, or the header Idempotency-Key for a single one.',
    bridgeBodyTooLarge: (maxBytes: number) =>
      `The body is larger than ${formatBytes(maxBytes, 'en')}. Send fewer events or bookings in one call.`,
    pushEventAdminOnly: (events: string) => `Only admins have these notifications: ${events}.`,

    // Camera for viewers (Cloudflare Realtime)
    cameraUnavailable: 'The camera is not set up for viewing through the app.',
    cameraFailed: 'The camera service did not answer. Try again in a moment.',
    cameraNotAllowed: 'You may not watch the camera here.',
    cameraViewerNotFound: 'This camera connection has ended. Connect again.',
    cameraTooManyViewers: 'Too many camera connections are open. Close one first.',

    // Slicing for users
    slicingNotAllowed: 'You may not slice this request.',
    slicingOffline:
      'The printer’s computer is not connected right now, so nothing can be sliced. Try again later.',
    slicingNotAvailable: 'Nothing can be sliced right now. Try again later or ask the admin.',
    slicingNotWaiting: 'Only a request that is still waiting can be sliced.',
    slicingNotAModel: 'Only an STL file or an unsliced 3MF project of the request can be sliced.',
    slicingNoProjects: 'The printer’s computer cannot slice 3MF projects yet. An STL file works.',
    slicingNotAProject: 'An STL file has no plates and no colours. Choose one filament for it.',
    slicingModelTooLarge: 'This file is too large to be sliced here.',
    slicingTooManyFilaments: (limit: number) =>
      `One print can have at most ${limit} different filaments. Give some colours the same one.`,
    slicingTooManyCopies: (limit: number) =>
      limit === 1
        ? 'The printer’s computer cannot print several copies at once yet.'
        : `At most ${limit} copies can be sliced at once.`,
    slicingTooManyModels: (limit: number) =>
      limit === 1
        ? 'The printer’s computer cannot put several models on one plate yet.'
        : `At most ${limit} different models can be sliced at once.`,
    slicingOthersNotStl: 'Only STL files of this request can share a plate.',
    slicingModelsTooLarge: 'These models are too large together to be sliced here. Slice them one by one.',
    slicingProfileUnknown: 'This profile cannot be chosen. Choose the profile again.',
    slicingSpoolUnknown: 'This spool is not in the inventory, or it has no filament left.',
    slicingBusy: 'You are slicing something already. Wait until it has ended.',
    slicingDailyLimit: (limit: number) => `You have sliced ${limit} times today. Try again tomorrow.`,
    slicingNotFound: 'This slicing was not found.',
    slicingNotYours: 'Only whoever started this slicing, or an admin, can cancel or discard it.',
    slicingNotCancellable: 'This slicing has ended already.',
    slicingNoPreview: 'This slicing has no preview.',
    slicingPreviewTooLarge: 'The preview is too large.',
    slicingTimeout: 'The printer’s computer did not report back in time. Slice again.',
    slicingLost: 'The printer’s computer lost this slicing (it was restarted). Slice again.',

    // Inventory
    photoNotFound: 'Photo was not found.',
    inventoryUnavailable: 'Inventory not available.',
  },

  /**
   * Inventory (admin section): errors of its services, the category checks the client shares, and the own zod
   * messages of src/shared/inventory/schemas.ts (keys there carry the prefix `inventory.`).
   */
  inventory: {
    // Images
    imageTypeExpected: 'Expected an image as image/webp or image/jpeg.',
    imageTooLarge: `The image is larger than ${Math.round(IMAGE_MAX_BYTES / 1024)} KB.`,
    imageBodyEmpty: 'The body is empty – expected the image.',
    imageInvalid: (type: string) => `The file is not a valid ${type} image.`,
    imageNotFound: 'Image not found.',

    // Categories
    categoryNotFound: (id: number) => `Category #${id} not found.`,
    categoryExists: (name: string) => `The category “${name}” already exists.`,
    categoryBuiltinRename: (name: string) => `“${name}” is a built-in category and cannot be renamed.`,
    categoryBuiltinDelete: (name: string) => `“${name}” is a built-in category and cannot be deleted.`,
    slicerPresetFilamentOnly: 'Only filament categories have an OrcaSlicer filament preset.',
    categoryIssue: (issue: CategoryIssue): string => {
      switch (issue.code) {
        case 'duplicate_field':
          return `The field “${issue.key}” already exists`;
        case 'builtin_weight_field':
          return `“${issue.key}” is built into filament categories`;
        case 'builtin_spool_field':
          return `“${issue.key}” is a built-in spool field of filament`;
        case 'default_not_number':
          return 'The default must be a number';
        case 'default_not_range':
          return 'The default must be a range like 230–250';
        case 'default_not_color':
          return 'The default must be a colour like #1A1A1A';
        case 'default_not_text':
          return 'The default must be text';
        case 'summary_not_field':
          return `“${issue.key}” is not a field of this category`;
        case 'summary_duplicate':
          return `“${issue.key}” is listed twice`;
      }
    },

    // Items
    itemNotFound: (id: number) => `Item #${id} not found.`,
    itemChangedMeanwhile:
      'The item was changed at the same moment (a weighing, a booking or another save). Load it again and repeat.',
    locationMissing: (id: number) => `Location #${id} does not exist.`,
    unknownLocation: 'Unknown location',
    rangeInvalid: (label: string) =>
      `“${label}” must be a range like 230–250 (or a single number), from 0 to ${RANGE_MAX_VALUE}.`,
    rangeInvalidShort: 'Expected a range like 230–250 or a single number',
    nameMissingFilament: 'Name missing: give `name` or `material`/`farbe_name`',
    estimatedStock: (name: string) =>
      `“${name}” has an estimated stock (low/medium/high) instead of a count. Set the level via PATCH ` +
      '{ "stock_level": "low" | "medium" | "high" } or switch back to counting with ' +
      '{ "stock_level": null, "quantity": … }.',
    weighOnlyFilament: 'Only filaments can be weighed. For parts, adjust the quantity.',
    tareMissing: 'No empty spool weight (leergewicht_g) is stored for this filament. Please add it first.',
    tareMissingShort: 'Empty spool weight missing',

    // Spool fields (AP-32)
    spoolFieldInvalid: (key: string): string => {
      switch (key) {
        case 'nfc_uid':
          return 'The NFC tag UID must be 4, 7 or 10 bytes in hex (8, 14 or 20 hex digits), e.g. 04A1B2C3D4E5F6';
        case 'bambu_tray_uuid':
          return 'The Bambu spool ID must be 32 hex digits and not all zeros';
        default:
          return 'The Bambu filament ID must be 2 to 16 letters or digits, e.g. GFL99';
      }
    },
    spoolFieldFilamentOnly: (key: string) => `“${key}” is a field of filament spools only`,
    spoolIdTaken: (key: string, value: string, name: string, id: number) =>
      `${key === 'nfc_uid' ? `The NFC tag ${value}` : `The Bambu spool ID ${value}`} already belongs to ` +
      `“${name}” (#${id}).`,
    spoolIdTakenShort: (name: string, id: number) => `Already belongs to “${name}” (#${id})`,
    spoolChanged: (key: string) =>
      `“${key}” of this spool is no longer what you read: someone else changed it in the meantime. Nothing was written.`,
    spoolChangedShort: 'Changed in the meantime',
    spoolIdTwiceInFile: (key: string, value: string, first: number, second: number) =>
      `${key === 'nfc_uid' ? `The NFC tag ${value}` : `The Bambu spool ID ${value}`} belongs to item #${first} ` +
      `and to item #${second} in the file; it may belong to one item only.`,
    lookupNeedsOne: 'Give exactly one of nfc_uid and bambu_tray_uuid.',
    spoolNotFound: (key: string, value: string) =>
      `${key === 'nfc_uid' ? `No item has the NFC tag ${value}` : `No item has the Bambu spool ID ${value}`}.`,

    // Filament bookings of the bridge
    notASpool: (id: number) => `Item #${id} is no filament spool.`,
    bookingNotFound: 'No such booking.',
    bookingNoQuestion: 'There is nothing to answer for this booking (any more).',
    bookingHasSpool: 'This booking has its spool already: it was deducted, and it is not deducted again.',

    // Locations
    locationNotFound: (id: number) => `Location #${id} not found.`,
    parentMissing: (id: number) => `Parent location #${id} does not exist.`,
    locationCycle: 'A location cannot be moved into itself or one of its sub-locations.',
    locationNotEmpty: (name: string, children: number, items: number) => {
      const parts: string[] = [];
      if (children > 0) parts.push(children === 1 ? '1 sub-location' : `${children} sub-locations`);
      if (items > 0) parts.push(items === 1 ? '1 item' : `${items} items`);
      return `“${name}” still contains ${parts.join(' and ')}. Move or delete them first.`;
    },
    locationNotEmptyShort: (name: string) => `“${name}” is not empty and cannot be deleted.`,

    // Import (restore from backup)
    importNotEmpty: (locations: number, categories: number, items: number) =>
      `The inventory already holds data (${plural(locations, 'location', 'locations')}, ` +
      `${plural(categories, 'category', 'categories')}, ${plural(items, 'item', 'items')}). An import replaces ` +
      'all of it. Repeat it with replace=true to confirm.',
    importDuplicateId: (id: number) => `ID ${id} appears more than once`,
    importDuplicateCategory: (name: string) =>
      `The category “${name}” appears more than once (names count without upper/lower case)`,
    importParentMissing: (id: number) => `Parent location #${id} is not in the file`,
    importLocationCycle: 'The locations form a cycle',
    importLocationMissing: (id: number) => `Location #${id} is not in the file`,

    /** Own zod messages of the inventory schemas. */
    validation: {
      attribute_value: 'Attribute values must be text, a number or true/false',
      attribute_key: 'Invalid attribute key: only a–z, 0–9 and _, starting with a letter',
      too_many_attributes: `At most ${MAX_ATTRIBUTES} attributes per item`,
      name_empty: 'Name must not be empty',
      name_too_long: `Name is too long (max. ${NAME_MAX_LENGTH} characters)`,
      not_negative: 'Must not be negative',
      price_too_high: 'Price is too high',
      category_empty: 'Category must not be empty',
      weight_not_negative: 'Weight must not be negative',
      field_key_pattern: 'Key: only a–z, 0–9 and _, starting with a letter',
      label_empty: 'Label must not be empty',
      category_name_too_long: `Name is too long (max. ${CATEGORY_NAME_MAX_LENGTH} characters)`,
      too_many_fields: `At most ${MAX_CATEGORY_FIELDS} fields per category`,
      too_many_summary: `At most ${MAX_SUMMARY_KEYS} fields on the card`,
      slicer_preset_too_long: `Preset name is too long (max. ${SLICER_PRESET_MAX_LENGTH} characters)`,
      slicer_preset_line: 'Preset name must be one line of text',
      slicer_preset_filament_only: 'Only filament categories have an OrcaSlicer filament preset',
      import_shape:
        'Expected an inventory export with `locations`, `categories` and `items` (at the top level or under `inventory`)',
      filament_unit: 'Filament always uses the unit g',
      filament_not_estimated: 'Only parts can have an estimated stock, filament is weighed',
      filament_category: 'Filament categories use the unit g and are never estimated',
      image_key_invalid: 'Not a photo of the inventory (expected items/{id}/{uuid}.webp or .jpg)',
      timestamp_invalid: 'Not a valid time (expected ISO 8601, e.g. 2026-12-11T14:03:00Z)',
    },
  },

  /** The printer bridge reports what happens on the machine (src/worker/services/bridge/). */
  bridge: {
    /** Lines the app writes into the history of a job, in the language of its owner. */
    history: {
      job_failed: 'The print failed.',
      job_cancelled: 'The print was cancelled.',
      outcome_bad: 'The print did not come out well.',
      job_removed: 'The print was taken out of the printer queue.',
      plate_missing: 'Not complete yet: a part that failed still has to be printed again.',
      not_started: 'A print did not start, and nothing else is queued at the printer.',
      start_after_end: "The printer's start of a print arrived after its end: nothing changed.",
    },
    /** Added to the line of a job event that arrived long after it happened (`lateBy`): it sent no push. */
    late: (minutes: number) => {
      const hours = Math.round(minutes / 60);
      const duration =
        hours < 48 ? plural(hours, 'hour', 'hours') : plural(Math.round(hours / 24), 'day', 'days');
      return `The printer reported this only ${duration} later, so no notification went out.`;
    },
  },

  /** Push notifications (in the language of the recipients). */
  push: {
    newJob: (printer: string, viaApi: boolean) => `New job (${printer}${viaApi ? ', via API' : ''})`,
    statusText: {
      queued: 'Waiting in the queue again.',
      printing: 'Is being printed now.',
      done: 'Is done and ready for pickup.',
      picked_up: 'Marked as picked up.',
      rejected: 'Was rejected.',
    },
    comment: (name: string, title: string) => `${name} on “${title}”`,
    testTitle: 'Notifications are working',
    testBody: 'This is how you find out when something happens with your print jobs.',
    /** What the printer reports through the bridge (AP-40), for admins. */
    machine: {
      finishedTitle: 'Print finished – clear the plate',
      finishedNothing: 'The plate has to be cleared before the next print.',
      failedTitle: {
        filament_runout: 'Print failed: the filament ran out',
        error: 'Print failed with an error',
        unknown: 'Print failed',
      },
      failedCheck: 'Check the printer and the plate.',
      pausedTitle: {
        filament_runout: 'Print paused: the filament ran out',
        filament_change: 'Print paused for a filament change',
        error: 'Print paused by an error',
        unknown: 'Print paused',
      },
      pausedWaiting: 'The printer waits for you.',
      runoutTitle: (what: string) => `Out of filament: ${what}`,
      runoutExternal: 'External spool',
      runoutWaiting: (name: string, percent: string) => `${name} is waiting at ${percent} %.`,
      runoutPrint: 'The print',
      runoutNext: 'Push in a new spool, then resume.',
      runoutNextExternal: 'Put in new filament, then resume.',
      printError: (code: string) => `Error ${code}.`,
      hmsTitle: 'Printer error',
      hmsNoText: 'The printer view shows what it means.',
      request: (title: string) => `“${title}”`,
      slicedTitle: 'Sliced by the requester',
      slicedBody: (name: string, title: string) => `${name}: “${title}”`,
      slicingDoneTitle: 'Slicing done',
      slicingFailedTitle: 'Slicing failed',
      slicingNotNeededTitle: 'Already sliced',
      slicingCancelledTitle: 'Slicing cancelled',
      file: (name: string, plate: number) => (plate > 1 ? `${name}, plate ${plate}` : name),
    },
  },
};

export type ApiMessages = typeof en;
