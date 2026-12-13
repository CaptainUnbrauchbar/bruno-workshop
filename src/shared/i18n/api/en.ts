// API-Texte, Englisch (Quelle; de.ts muss dieselbe Form haben). Der Worker bündelt alle Sprachen (Fehler,
// Validierung, Push), der Client lädt nur die aktive (Status- und Druckernamen). Keine DOM- oder Workers-APIs.

import { formatBytes } from '../../format';
import {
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
  /** Status der Aufträge. */
  status: {
    queued: 'Waiting',
    printing: 'Printing',
    done: 'Ready for pickup',
    picked_up: 'Picked up',
    rejected: 'Rejected',
  },
  printer: { '3d': '3D print', paper: 'Paper print' },
  colorMode: { bw: 'Black & white', color: 'Colour' },
  fileKind: { model: '3D model', image: 'Photo', document: 'PDF' },

  /** Eigene Meldungen der zod-Schemas (Schlüssel in schemas.ts). */
  validation: {
    name_empty: 'Name must not be empty',
    name_too_long: `Name is too long (max. ${USER_NAME_MAX} characters)`,
    pin_too_short: `PIN needs at least ${PIN_MIN} characters`,
    pin_too_long: `PIN is too long (max. ${PIN_MAX} characters)`,
    pin_whitespace: 'PIN must not contain spaces',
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
  },

  errors: {
    invalidInput: (summary: string) => `Invalid input – ${summary}`,
    unknownPath: (method: string, path: string) => `Unknown API path: ${method} ${path}`,
    invalidJson: 'The request body is not valid JSON.',
    unsupportedContentType: 'Unsupported Content-Type. Expected application/json.',
    csrf: 'Request from a foreign origin rejected (CSRF protection).',
    requestFailed: 'The request failed.',
    internal: 'Internal error. Details are in the worker log.',

    // Anmeldung
    loginRequired: 'Please sign in.',
    invalidToken: 'Invalid or revoked API token.',
    sessionOnly: 'This only works when signed in to the app, not with an API token.',
    adminOnly: 'This area is for admins only.',
    accountDisabled: 'Your account is deactivated. Please contact the admin.',
    wrongNameOrPin: 'Wrong name or PIN.',
    currentPinWrong: 'The current PIN is wrong.',
    samePin: 'The new PIN is the same as the current one.',
    attemptsLeft: (n: number) => `${plural(n, 'attempt', 'attempts')} left.`,
    tooManyAttempts: (wait: string) => `Too many failed attempts. Try again in ${wait}.`,
    wait: (seconds: number) => {
      const minutes = Math.ceil(seconds / 60);
      return minutes >= 90
        ? plural(Math.round(minutes / 60), 'hour', 'hours')
        : plural(minutes, 'minute', 'minutes');
    },

    // Aufträge
    jobNotFound: (id: number) => `Job #${id} was not found.`,
    jobNotEditable:
      'The job is no longer waiting and can no longer be changed. Message the admin if something should change.',
    jobPrinting: 'The job is being printed right now and can no longer be withdrawn.',
    jobArchived:
      'The job has already been handled and stays in the archive. Only waiting jobs can be withdrawn.',
    tooManyQueued: `You already have ${MAX_QUEUED_PER_USER} waiting jobs. Wait until some are printed or withdraw some.`,
    moveQueuedOnly: 'Only waiting jobs can be moved.',
    filamentOnly3d: 'Filament usage only exists for 3D jobs.',
    filamentAlreadyDeducted:
      'The usage has already been deducted from the inventory. Correct it in the inventory app if needed.',
    eventNotFound: (id: number) => `Entry #${id} was not found.`,
    commentNotFound: (id: number) => `Message #${id} was not found.`,
    ownCommentsOnly: 'You can only delete your own messages.',

    // Dateien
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

    // Nutzer und Tokens
    userNotFound: (id: number) => `User #${id} was not found.`,
    nameTaken: (name: string) => `The name “${name}” already exists.`,
    cannotRemoveOwnAdmin: 'You cannot remove your own admin rights.',
    needOneAdmin: 'There must be at least one active admin.',
    cannotDeactivateSelf: 'You cannot deactivate yourself.',
    cannotDeleteSelf: 'You cannot delete yourself.',
    tooManyTokens: (max: number) => `At most ${max} tokens. Delete an old one first.`,
    tokenNotFound: (id: number) => `Token #${id} was not found.`,

    // Inventar
    photoNotFound: 'Photo was not found.',
    inventoryUnreachable: 'The inventory app cannot be reached right now.',
    inventoryUnavailable: 'Inventory not available.',
    inventoryDenied: 'The inventory app denies access (check INVENTORY_API_TOKEN).',
    inventoryPartNotFound: 'Part not found in the inventory app.',
    inventoryHttp: (status: number) => `The inventory app responds with HTTP ${status}.`,
    inventoryNoImage: 'The inventory app does not return an image.',
    inventoryNotConfigured: 'The inventory app is not set up (INVENTORY_URL).',
    chooseSpool: 'Please choose a spool to deduct from.',
    spoolGone: 'The spool no longer exists in the inventory.',
    notDeducted: 'The usage was not deducted.',
  },

  /** Push-Benachrichtigungen (in der Sprache der Empfänger). */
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
  },
};

export type ApiMessages = typeof en;
