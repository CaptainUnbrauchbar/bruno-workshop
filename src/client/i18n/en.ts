// UI texts, English (source; de.ts must have the same shape). Values are texts or functions with typed
// parameters. Names of statuses, printers and others that the worker needs too are in src/shared/i18n/api/
// and are added in the client under `t.api` (see ./index.ts).

import type { MaterialKey } from '../../shared/filaments';
import { formatNumber, plural } from '../../shared/i18n/core';
import { ADMIN_PIN_MIN, FILE_RETENTION_DAYS, PIN_MAX, PIN_MIN } from '../../shared/jobs';
import { PRINTER_SNAPSHOT_VERSION } from '../../shared/printer';

const common = {
  loading: 'Loading …',
  cancel: 'Cancel',
  close: 'Close',
  back: 'Back',
  save: 'Save',
  delete: 'Delete',
  edit: 'Edit',
  label: 'Label',
  deleted: (name: string) => `“${name}” deleted.`,
  yes: 'yes',
  no: 'no',
  saving: 'Saving …',
  checkFields: 'Please check the marked fields.',
  pleaseWait: 'Please wait …',
  later: 'Later',
  retry: 'Try again',
  loadFailed: 'Loading failed',
  unknownError: 'Unknown error',
  dismissMessage: 'Close message',
  admin: 'Admin',
  signedIn: 'Signed in',
  search: 'Search …',
  clearSearch: 'Clear search',
  offlineHint: 'Offline – changes need a connection.',
  networkError: 'No connection to the server. Are you offline?',
  unexpectedResponse: (status: number) => `Unexpected response from the server (HTTP ${status}).`,
};

const nav = {
  main: 'Main navigation',
  myJobs: 'My jobs',
  mine: 'Mine',
  new: 'New',
  newJob: 'New job',
  queue: 'Queue',
  /** Label in the tab bar of the phone, where five entries share the width. */
  queueShort: 'Queue',
  users: 'Users',
  more: 'More',
  inventory: 'Inventory',
  printer: 'Printer',
  newItem: 'New item',
};

const app = {
  notFoundTitle: 'Page not found',
  notFoundText: 'This address does not exist in the app.',
  toMyJobs: 'To my jobs',
  adminOnlyTitle: 'Admins only',
  adminOnlyText: 'This area is for managing the queue and the inventory.',
  errorTitle: 'Something went wrong',
  reload: 'Reload app',
  updateAvailable: 'New version available',
  updateReload: 'Reload',
  offlineBanner:
    'Offline – you are seeing the last loaded state. Changes are possible again once you are back online.',
  loadingJobs: 'Loading jobs …',
  searchJobs: 'Search jobs',
};

const theme = {
  label: 'Appearance',
  system: 'System',
  light: 'Light',
  dark: 'Dark',
};

const activity = {
  title: 'History',
  deleteMessage: 'Delete message',
  you: 'You',
  deletedPerson: 'Deleted person',
  submitted: 'Submitted',
  submittedBy: (name: string | null) => `Submitted by ${name}`,
  loading: 'Loading history',
  loadFailed: 'History not loaded.',
  admin: 'the admin',
  messageTo: (partner: string | null) => `Message to ${partner}`,
  notifiesAdmin: 'The admin gets a notification.',
  notifiesUser: (name: string | null) => `${name} gets a notification.`,
  send: 'Send',
  deleteTitle: 'Delete message?',
  deleteText: (body: string) => `“${body}” will be removed for everyone.`,
};

const jobs = {
  nextAction: { queued: 'Start print', printing: 'Done', done: 'Picked up' } as Partial<
    Record<'queued' | 'printing' | 'done' | 'picked_up' | 'rejected', string>
  >,
  filter: {
    open: 'Open',
    queued: 'Waiting',
    printing: 'Printing',
    done: 'Ready for pickup',
    closed: 'Archive',
  },
  place: (position: number) => `Place ${position}`,
  placeOf: (position: number, total: number) => `Place ${position} of ${total}`,
  placeShort: 'Place',
  ofTotal: (total: number) => `of ${total}`,
  /** Short status in the stub of the queue ticket. */
  stub: {
    queued: 'Waiting',
    printing: 'Printing',
    done: 'Done',
    picked_up: 'Picked up',
    rejected: 'Rejected',
  },
  printingNow: 'Being printed right now',
  readyNow: 'Done – ready for pickup',
  sentence: (p: {
    position: string;
    printer: string;
    ahead: number;
    own: boolean;
    printing: number;
    viaApi: boolean;
  }) => {
    const ahead =
      p.ahead === 0
        ? p.own
          ? 'You are next'
          : 'Next in line'
        : `${p.ahead} ${p.ahead === 1 ? 'job' : 'jobs'} ahead${p.own ? ' of you' : ''}`;
    const printing =
      p.printing === 1
        ? ', one is being printed right now'
        : p.printing > 1
          ? `, ${p.printing} are being printed right now`
          : '';
    const api = p.viaApi ? ' Submitted via the API: new jobs from the app take priority.' : '';
    return `${p.position} (${p.printer}). ${ahead}${printing}.${api}`;
  },
  due: (days: number) =>
    days === 0
      ? 'today'
      : days === 1
        ? 'tomorrow'
        : days > 1
          ? `in ${days} days`
          : days === -1
            ? 'overdue since yesterday'
            : `overdue for ${-days} days`,
  dueBy: (date: string) => `by ${date}`,
  viaApi: 'via API',
  viaApiTitle: 'Submitted via the API – jobs from the app take priority',
  newMessages: (n: number) => (n === 1 ? '1 new message' : `${n} new messages`),
  statusToast: (title: string, status: string) => `“${title}”: ${status}`,
  moveUp: 'One place forward',
  moveDown: 'One place back',
};

const login = {
  title: 'Sign in',
  tagline: 'Submit and track 3D and paper print jobs',
  setupTitle: 'No account set up yet',
  setupBefore: 'Create the first admin in the project folder:',
  setupNamePlaceholder: 'Your name',
  setupAfter: 'Details are in',
  name: 'Name',
  pin: 'PIN',
  hidePin: 'Hide PIN',
  showPin: 'Show PIN',
  missing: 'Please enter your name and PIN.',
  checking: 'Checking …',
  submit: 'Sign in',
  letterKeyboard: 'Keyboard with letters',
  numberKeyboard: 'Number keyboard',
  footer:
    'No account yet? Ask the admin. This device stays signed in as long as you use it at least every 180 days.',
};

const myJobs = {
  title: 'My jobs',
  emptyTitle: 'No jobs yet',
  emptyAction: 'Submit your first job',
  emptyText:
    'Describe what should be printed and attach links, STL files or photos. This is where you will see when it is your turn.',
  ready: (n: number) =>
    n === 1 ? 'One job is done and ready for pickup.' : `${n} jobs are done and ready for pickup.`,
  open: 'Open',
  nothingOpen: 'Nothing open right now.',
  archive: 'Archive',
  showAllArchive: (n: number) => `Show all ${n} in the archive`,
  greeting: (name: string, open: number) => `Hello ${name}${open > 0 ? ` · ${open} open` : ''}`,
  newJob: 'Submit a new job',
};

const more = {
  title: 'More',
  account: 'Account',
  user: 'User',
  changePin: 'Change PIN',
  changePinHint: 'Other devices are signed out',
  language: 'Language',
  languageDefault: (name: string) => `App default (${name})`,
  languageHint: 'Applies on all your devices.',
  languageSaved: (name: string) => `Language: ${name}`,
  logout: 'Sign out',
  logoutHint: 'Sign out this device and clear the offline storage',
  notifications: 'Notifications',
  scripts: 'For scripts and AI agents',
  bridge: 'Printer',
  admin: 'Administration',
  manageUsers: 'Manage users',
  manageUsersHint: 'Create accounts, reset PINs, block',
  storage: 'Storage & backups',
  storageHint: 'Clean up files, download backups',
  apiDocs: 'API description',
  apiDocsHint: 'OpenAPI for scripts and AI agents',
  transfer: 'Import & restore',
  transferHint: 'Import an export file, restore a backup',
  appearance: 'Appearance',
  howItWorks: 'How it works',
  statusHelp: {
    queued: 'Your job is in the queue. Until it starts, you can still change or withdraw it.',
    printing: 'Running on the printer right now.',
    done: 'Printed – please pick it up.',
    picked_up: `Finished. The job stays in your archive; attached files are deleted after ${FILE_RETENTION_DAYS} days.`,
    rejected: 'Not possible like this. The history says why – reply there if you have questions.',
  },
};

const pin = {
  title: 'Change PIN',
  description: 'Takes effect immediately. All other devices are signed out, this one stays signed in.',
  currentRequired: 'Please enter your current PIN.',
  nextInvalid: `The new PIN needs ${PIN_MIN}–${PIN_MAX} characters without spaces.`,
  same: 'The new PIN is the same as the current one.',
  mismatch: 'The two entries do not match.',
  changed: 'PIN changed. Other devices are now signed out.',
  current: 'Current PIN',
  next: 'New PIN',
  nextHint: `${PIN_MIN}–${PIN_MAX} characters. 6 digits are much safer than 4 – and no date of birth.`,
  adminNextInvalid: `As an admin you need ${ADMIN_PIN_MIN}–${PIN_MAX} characters without spaces.`,
  adminNextHint: `At least ${ADMIN_PIN_MIN} characters, because admins reach the inventory and every job. Letters are allowed – a password is safer than digits alone.`,
  repeat: 'Repeat new PIN',
  hide: 'Hide PINs',
  show: 'Show PINs',
  saving: 'Saving …',
  submit: 'Change PIN',
};

const push = {
  title: 'Notifications',
  state: {
    unsupported: 'This browser cannot receive notifications.',
    'ios-install':
      'On the iPhone, notifications only work in the installed app: Share → “Add to Home Screen”, then open it from there.',
    'no-worker': 'The app has not fully loaded yet. Reload the page and try again.',
    denied: 'Notifications are blocked for this site. Allow them in the browser settings.',
    off: 'Find out right away when your job is being printed, is done or someone writes.',
    on: 'On for this device. You get notified about status changes and new messages.',
  },
  checking: 'Checking …',
  adminToo: ' As an admin, also for new jobs.',
  switchLabel: 'Notifications on this device',
  testSent: 'Test message sent.',
  testFailed: 'No message delivered. Switch notifications off and on again.',
  failed: (message: string) => `Notifications: ${message}`,
  sendTest: 'Send test message',
  bannerIosTitle: 'Notifications on your iPhone?',
  bannerTitle: 'Get notified when it is done?',
  bannerIosText: 'Install the app: Share → “Add to Home Screen”. Then switch them on under “More”.',
  bannerText: 'A notification when your job is being printed, is done or someone writes.',
  enable: 'Switch on',
  hideHint: 'Hide hint',
};

const tokens = {
  title: 'API tokens',
  intro:
    'For scripts and AI agents: submit and query jobs without a PIN. Jobs submitted this way have lower priority – jobs from the app go first.',
  new: 'New',
  lastUsed: (relative: string) => `last used ${relative}`,
  neverUsed: 'never used',
  revokeLabel: (name: string) => `Revoke token ${name}`,
  createdTitle: 'Token created',
  newTitle: 'New API token',
  revokeTitle: 'Revoke token?',
  revokeText: (name: string) => `Scripts that use “${name}” will no longer have access.`,
  revoke: 'Revoke',
  purpose: 'What for?',
  purposePlaceholder: 'e.g. Claude, slicer script',
  purposeHint: 'Only for recognising it. The token can do everything you can.',
  create: 'Create token',
  copied: 'Copied.',
  copyFailed: 'Copying did not work – please select it by hand.',
  showOnceBefore: 'Copy the token now. It is shown ',
  showOnceStrong: 'only this once',
  showOnceAfter: '.',
  copy: 'Copy token',
  example: 'Example and API description',
  docsBefore: 'All endpoints are in the',
  docsLink: 'OpenAPI description',
  docsAfter: '. AI agents can read it directly.',
};

const bridge = {
  title: 'Printer bridge',
  intro:
    'The bridge on the home server connects the app with the printer. Your browser talks to it directly; address and token stay on this device.',
  notConfigured: 'Not set up on this device yet.',
  url: 'Address of the bridge',
  urlPlaceholder: 'https://bridge.example.net',
  urlHint:
    'The HTTPS address of the bridge in your private network (VPN). Plain http only for this computer.',
  token: 'Bridge token',
  tokenHint:
    'The admin token from the configuration of the bridge (ADMIN_TOKEN). It stays on this device and never goes to the server of the app.',
  tokenStored: 'stored on this device',
  showToken: 'Show token',
  hideToken: 'Hide token',
  setUp: 'Set up',
  change: 'Change',
  save: 'Save on this device',
  saved: 'Bridge saved on this device.',
  saveFailed: 'This device cannot store it (private mode?).',
  remove: 'Remove',
  removeTitle: 'Remove the bridge from this device?',
  removeText:
    'Address and token are deleted from this device. The bridge itself stays as it is. Signing out removes them too.',
  removed: 'Bridge removed from this device.',
  test: 'Test connection',
  testing: 'Testing …',
  connected: (version: string) => `Connected – bridge version ${version}.`,
  mockHardware: 'It runs with simulated hardware (MOCK_HARDWARE).',
  urlErrors: {
    empty: 'Please enter the address of the bridge.',
    invalid: 'That is not a valid address. Example: https://bridge.example.net',
    scheme: 'The address must start with https:// (http:// only for this computer).',
    credentials: 'The address must not contain a user name or password.',
    query: 'The address must not contain ? or #.',
    same_origin: 'That is the address of this app, not of the bridge.',
  },
  tokenErrors: {
    empty: 'Please enter the token.',
    spaces: 'The token contains spaces – copy it again.',
    short: 'Too short: bridge tokens have at least 32 characters.',
  },
  status: {
    unconfigured: 'Not set up',
    checking: 'Checking',
    connected: 'Connected',
    token: 'Token refused',
    unreachable: 'Unreachable',
  },
  statusLabel: (status: string) => `Printer bridge: ${status}`,
  errors: {
    network: 'The bridge cannot be reached.',
    timeout: 'The bridge did not answer in time.',
    unauthorized: 'The bridge refused the token.',
    forbidden: 'The bridge does not accept this token here.',
    invalidResponse: (status: number) =>
      status
        ? `Something other than the bridge answered (HTTP ${status}).`
        : 'Something other than the bridge answered.',
    http: (status: number) => `The bridge reported an error (HTTP ${status}).`,
    unknown: 'The connection test failed.',
    unsupportedVersion: (version: string) =>
      `The bridge speaks a newer version of the printer data (version ${version}); this app reads version ${PRINTER_SNAPSHOT_VERSION}.`,
  },
  hints: {
    network:
      'Is this device in the private network (VPN, e.g. your tailnet) of the bridge, and is the address right?',
    origin: (origin: string) => `The bridge only answers this app if ${origin} is in its APP_ORIGINS.`,
    certificate:
      'Open the address once in the browser: a certificate warning means the bridge needs a valid HTTPS certificate.',
    running: 'Is the home server on and the bridge running?',
    token: 'Copy the admin token again from the configuration of the bridge (ADMIN_TOKEN).',
    adminToken: 'Use the admin token, not the token of the panel or the slicer.',
    address: 'Check the address: it should point to the bridge itself.',
    serverMessage: (message: string) => `The bridge says: ${message}`,
    updateApp:
      'Update the app (reload it); if that does not help, an app version that reads it is still to come.',
  },
};

const printer = {
  title: 'Printer',
  state: {
    idle: 'Idle',
    preparing: 'Preparing',
    printing: 'Printing',
    paused: 'Paused',
    finished: 'Finished',
    failed: 'Failed',
    unknown: 'Unknown',
  },
  /** Marker next to the title when no real printer stands behind the values. */
  sourceMarker: { simulation: 'Simulated', replay: 'Replay' },
  simulationNote:
    'The bridge runs with simulated hardware (MOCK_HARDWARE): these values are made up, no printer stands behind them.',
  replayNote: 'The bridge plays back recordings of the printer: these values are not live.',
  unknown: 'unknown',
  dash: '–',
  percent: (value: string) => `${value}%`,
  degrees: '°C',
  heaterOff: '°C · off',
  targetDegrees: (value: string) => `/ ${value} °C`,
  since: (time: string) => `since ${time}`,
  approx: (time: string) => `approx. ${time}`,
  layers: (current: string, total: string) => `${current} / ${total}`,
  noJob: 'No print on the printer',
  noJobHint: 'A print shows here as soon as it starts.',
  jobUnnamed: 'Print without a name',
  plate: (n: string) => `Plate ${n}`,
  progress: 'Progress',
  remaining: 'Remaining',
  finishAt: 'Done at',
  started: 'Started',
  layer: 'Layer',
  nozzle: 'Nozzle',
  bed: 'Bed',
  chamber: 'Chamber',
  usbIn: 'USB stick inserted',
  usbOut: 'No USB stick – a print needs one',
  doorOpen: 'Door open',
  doorClosed: 'Door closed',
  controlsLater: 'Pause, cancel and speed follow once the bridge offers them.',
  camera: 'Camera',
  cameraLater: 'The camera image comes later – the bridge does not offer it yet.',
  ams: 'AMS',
  amsUnit: (letter: string) => `AMS ${letter}`,
  noAms: 'No AMS reported.',
  humidity: (value: string) => `Humidity ${value}`,
  humidityUnknown: 'Humidity unknown',
  active: 'active',
  slotEmpty: 'Empty',
  slotUnknown: 'Unknown',
  noSpool: 'no spool',
  filamentUnknown: 'Unknown filament',
  color: (hex: string) => `Colour ${hex}`,
  colorUnknown: 'Colour unknown',
  remain: (percent: string) => `${percent} left`,
  remainUnknown: 'Remaining unknown',
  remainNoTag: 'Remaining unknown (no RFID tag)',
  external: 'External',
  externalNotReported: 'not reported',
  details: 'Plate and printer',
  plateState: { clear: 'Plate clear', occupied: 'Plate occupied', unknown: 'Plate unknown' },
  plateHint: {
    clear: 'Someone confirmed the plate is empty.',
    occupied: 'A print is on the plate, or was – someone has to clear it.',
    unknown: 'The bridge does not know what is on the plate (after a restart, for example).',
  },
  plateType: 'Plate type',
  plateTypeUnset: 'not set',
  firmware: 'Firmware',
  firmwareOf: (name: string) => `Firmware ${name}`,
  lastReport: 'Last report',
  noReport: 'none yet',
  source: 'Source',
  sourceName: { printer: 'Printer', simulation: 'Simulation', replay: 'Replay' },
  updated: 'Updated',
  notSetUpTitle: 'The bridge is not set up on this device',
  notSetUpText:
    'The printer is reached through the bridge on the home server. Enter its address and your admin token once on this device.',
  setUp: 'Set up the bridge',
  toSettings: 'Bridge settings',
  loading: 'Asking the bridge …',
  stale: (time: string) => `The bridge does not answer – these are the values from ${time}.`,
  printerAway: (time: string) =>
    `The bridge has not reached the printer since ${time}. These are the last values it knows.`,
  printerAwayNoSince: 'The bridge cannot reach the printer. These are the last values it knows.',
  printerAwayShort: 'Printer: not reachable from the bridge',
};

const maintenance = {
  title: 'Storage & backups',
  files: 'Files',
  fileCount: (n: number) => `${formatNumber(n, 'en')} ${n === 1 ? 'file' : 'files'}`,
  expiredFiles: (n: number) => `${formatNumber(n, 'en')} ${n === 1 ? 'expired file' : 'expired files'}`,
  retention: (days: number) =>
    `Files of picked-up and rejected jobs are deleted automatically after ${days} days (every night). The jobs stay in the archive.`,
  purgeButton: (files: string, size: string) => `Delete ${files} now (${size})`,
  backups: 'Backups',
  backupNow: 'Back up now',
  backupCreated: 'Backup created.',
  backupInfo:
    'Automatically every Sunday, the last 5 are kept. Contains: users (without PINs), jobs, history and the inventory – no files or photos.',
  noBackups: 'No backups yet.',
  download: 'Download',
  exportJson: 'Download current state as JSON',
  purgeTitle: 'Delete expired files?',
  purgeText: 'The files are deleted permanently; the jobs stay in the archive.',
  purged: (files: string, size: string) => `${files} deleted, ${size} freed.`,
};

const users = {
  title: 'Users',
  activeCount: (n: number) => `${n} active`,
  new: 'New',
  loading: 'Loading users …',
  empty: 'No users yet',
  intro:
    'Create an account with name and PIN for each person and pass it on. Everyone sees only their own jobs; admins see everything. Permissions open the inventory (read-only) or API tokens to single people.',
  you: '(you)',
  deactivated: 'Deactivated',
  summary: (open: number, total: number) => `${open} open · ${total} total`,
  lastLogin: (relative: string) => `last signed in ${relative}`,
  neverLoggedIn: 'never signed in',
  newUser: 'New user',
  createdText: 'The account has been created.',
  pinSavedText: 'The new PIN has been saved.',
  passOnBefore: ' Pass these details on to ',
  passOnAfter: ' – the PIN is only shown now.',
  address: 'Address',
  name: 'Name',
  pin: 'PIN',
  credentialsText: (app: string, address: string, name: string, pin: string) =>
    `${app}: ${address}\nName: ${name}\nPIN: ${pin}`,
  credentialsCopied: 'Credentials copied.',
  copyFailed: 'Copying did not work – please write it down.',
  copyCredentials: 'Copy credentials',
  hidePin: 'Hide PIN',
  showPin: 'Show PIN',
  random: 'Random',
  role: 'Role',
  roleUser: 'User',
  roleAdmin: 'Admin',
  done: 'Done',
  nameRequired: 'Please enter a name.',
  pinLength: `The PIN needs ${PIN_MIN}–${PIN_MAX} characters.`,
  adminPinLength: `Admins need a PIN or password of ${ADMIN_PIN_MIN}–${PIN_MAX} characters.`,
  adminPinRequired: `Whoever becomes an admin needs a new PIN or password of at least ${ADMIN_PIN_MIN} characters.`,
  saved: (name: string) => `“${name}” saved.`,
  nameHint: 'The person signs in with this. Upper/lower case does not matter.',
  newPin: 'New PIN (empty = unchanged)',
  newPinHint: 'A new PIN signs out all devices of the person.',
  pinHint: '6 digits are a good compromise.',
  adminPinHint: `Admins need at least ${ADMIN_PIN_MIN} characters. Letters are allowed.`,
  adminNewPinHint: `At least ${ADMIN_PIN_MIN} characters for admins. A new PIN signs out all devices of the person.`,
  newPinForAdmin: 'New PIN (needed for the admin role)',
  ownRole: 'You cannot change your own role.',
  adminRoleHint: 'Sees and manages all jobs and users.',
  userRoleHint: 'Sees only their own jobs, plus what the permissions below allow.',
  permissions: 'Permissions',
  permissionLabels: {
    'inventory.part': 'Inventory: parts',
    'inventory.filament': 'Inventory: filaments',
    api_tokens: 'API tokens',
  },
  permissionHints: {
    'inventory.part': 'Sees the parts in the inventory (read-only).',
    'inventory.filament': 'Sees the filament spools in the inventory (read-only).',
    api_tokens: 'May create personal tokens for scripts and AI agents.',
  },
  adminHasAllPermissions: 'Admins have every permission.',
  tokensWillBeDeleted: 'Saving deletes the API tokens of this person.',
  permissionBadgeInventory: 'Inventory',
  permissionBadgeTokens: 'API',
  active: 'Active',
  activeHint: 'Can sign in. Tap to block.',
  deactivatedHint: 'Cannot sign in; jobs are kept.',
  create: 'Create account',
  deleteUser: 'Delete user',
  deleteTitle: (name: string) => `Delete ${name}?`,
  deleteBefore: 'Permanently deletes the account',
  deleteJobs: (n: number) => `all ${n} ${n === 1 ? 'job' : 'jobs'} including files`,
  deleteAnd: 'and',
  deleteAfter: '. To block temporarily, choose “Deactivated” instead.',
  deleteConfirm: 'Delete permanently',
  deleted: (name: string) => `“${name}” deleted.`,
};

const queue = {
  subtitle: (waiting: number, printing: number) => `${waiting} waiting · ${printing} printing`,
  nothingFound: 'Nothing found',
  noJobs: 'No jobs',
  resetFilters: 'Reset filters',
  noMatch: (q: string) => `No job matches “${q}”.`,
  nothingToDo: 'Nothing to do in this view right now.',
  printer: 'Printer',
  all: 'All',
  search: 'Search: title, name, file …',
  status: 'Status',
};

const files = {
  download: 'Download',
  downloadSize: (size: string) => `Download (${size})`,
  photo: 'Photo',
  showPhoto: (name: string) => `Show photo ${name} large`,
  preview: '3D preview',
  previewOf: (name: string) => `3D preview of ${name}`,
  deletedOn: (date: string) => `deleted on ${date}`,
  solid: 'solid',
  rotateHint: 'Rotate with one finger, zoom with two',
  noPreview: 'There is no preview for this format.',
  loadingModel: 'Loading model …',
  loadingViewer: 'Loading 3D view …',
  modelLoadFailed: 'The model could not be loaded.',
  modelUnreadable: 'The model cannot be displayed. Downloading still works.',
  noWebgl: 'Your browser cannot display 3D graphics (WebGL).',
  viewerLabel: '3D view of the model. Rotate with one finger, zoom with two.',
  tooMany: (max: number, free: number) => `At most ${max} files per job – ${free} left.`,
  shrinkingPhoto: 'Shrinking photo …',
  shrinkingPhotoOf: (i: number, n: number) => `Shrinking photo ${i} of ${n} …`,
  checkingModel: 'Checking model …',
  checkingModelOf: (i: number, n: number) => `Checking model ${i} of ${n} …`,
  allowed: (name: string, extensions: string) => `“${name}”: allowed are ${extensions}.`,
  tooLarge: (name: string, max: string) => `“${name}” is larger than ${max}.`,
  empty: (name: string) => `“${name}” is empty.`,
  failed: (name: string, reason: string | null) => `“${name}”: ${reason ?? 'could not be processed.'}`,
  choose: (kind: string) => `Choose ${kind}`,
  limits: (model: string, pdf: string) =>
    `3D models (STL, 3MF, OBJ, STEP) up to ${model}, PDFs up to ${pdf}. Photos are shrunk automatically.`,
  removedOnSave: 'will be removed when saving',
  keep: (name: string) => `Keep ${name}`,
  remove: (name: string) => `Remove ${name}`,
  newFile: 'new',
  photoConvertFailed: 'The photo could not be converted.',
  photoFormatUnsupported: 'The browser cannot read this image format.',
  photoProcessFailed: 'The photo could not be processed.',
  photoTooLarge: 'The photo is still too large even when heavily shrunk.',
};

const queueCards = {
  waiting: (_n: number) => 'waiting',
  printing: (n: number) => `${n} printing`,
  idle: 'Printer free',
};

/** Cost comparison of the materials, right above the submit button of the job form. */
const cost = {
  title: 'What does it cost?',
  weight: (grams: string) => `Model approx. ${grams}`,
  forRequest: (n: number) => (n === 1 ? 'For 1 piece' : `For ${n} pieces`),
  per10g: 'Price of 10 g of filament',
  fromModel: (n: number) =>
    `Estimated from the model with the usual infill, for ${n === 1 ? '1 piece' : `${n} pieces`}.`,
  noModel: 'With a 3D model we estimate the whole part.',
  sources: 'Prices: the spools in stock, otherwise the typical market price.',
  waiting: (n: number) => `${n} waiting`,
  /** Next to the submit button without a model. */
  per10gValue: (price: string) => `${price} / 10 g`,
};

interface MaterialTexts {
  name: string;
  summary: string;
  pros: string[];
  cons: string[];
}

const materials: Record<MaterialKey, MaterialTexts> = {
  PLA: {
    name: 'PLA',
    summary: 'The standard for decoration, prototypes and indoor parts.',
    pros: ['Easy and precise to print', 'Many colours, inexpensive', 'Hardly any smell'],
    cons: ['Softens from about 55 °C (car, sun)', 'Rather brittle', 'Not for outdoors'],
  },
  'PLA-CF': {
    name: 'PLA-CF',
    summary: 'PLA with carbon fibres – stiff, dimensionally stable and with a fine matte surface.',
    pros: ['Very stiff and dimensionally stable', 'Matte, technical look', 'Prints almost as easily as PLA'],
    cons: ['More brittle than regular PLA', 'Softens from about 55 °C like PLA', 'Needs a hardened nozzle'],
  },
  PETG: {
    name: 'PETG',
    summary: 'Tough and robust – good for functional parts and mounts.',
    pros: [
      'Impact-resistant, bends instead of breaking',
      'Withstands up to about 75 °C',
      'Resistant to water and chemicals',
    ],
    cons: ['Strings easily', 'Surface less fine than PLA'],
  },
  'PETG-CF': {
    name: 'PETG-CF',
    summary: 'PETG with carbon fibres – stiff functional parts with a matte surface.',
    pros: [
      'Stiffer than PETG, hardly any stringing',
      'Withstands up to about 75 °C',
      'Matte, technical look',
    ],
    cons: ['Less tough than regular PETG', 'Needs a hardened nozzle', 'More expensive'],
  },
  PCTG: {
    name: 'PCTG',
    summary: 'Related to PETG (not PC), but tougher – for robust and also clear, transparent parts.',
    pros: [
      'More impact-resistant than PETG',
      'Glossy, transparent colours are very clear',
      'Little warping, easy to print',
    ],
    cons: ['Only withstands up to about 70 °C', 'Strings easily', 'More expensive than PETG'],
  },
  TPU: {
    name: 'TPU (flexible)',
    summary: 'Rubber-like – for bumpers, seals, grips and cases.',
    pros: ['Flexible and shock-absorbing', 'Very abrasion-resistant', 'Non-slip'],
    cons: ['Prints slowly', 'Fine details are difficult', 'More expensive'],
  },
  ASA: {
    name: 'ASA',
    summary: 'Weatherproof – the choice for parts that stay outdoors.',
    pros: ['UV- and weather-resistant', 'Withstands up to about 95 °C', 'Nice matte surface'],
    cons: ['Warps on large parts', 'Fumes while printing', 'More expensive'],
  },
  'ASA-CF': {
    name: 'ASA-CF',
    summary: 'ASA with carbon fibres – weatherproof and especially stiff, for outdoor parts.',
    pros: ['UV- and weather-resistant', 'Very stiff, warps less than ASA', 'Matte, technical look'],
    cons: ['Needs a hardened nozzle', 'Fumes while printing', 'Expensive'],
  },
  ABS: {
    name: 'ABS',
    summary: 'Heat-resistant and easy to post-process.',
    pros: ['Withstands up to about 95 °C', 'Can be sanded and glued', 'Tough'],
    cons: ['Warps easily', 'Smells while printing', 'Not UV-resistant'],
  },
  PC: {
    name: 'PC',
    summary: 'Very strong and heat-resistant – for technical parts.',
    pros: ['Withstands up to about 110 °C', 'Very impact-resistant', 'Dimensionally stable'],
    cons: ['Needs high temperatures', 'Warps a lot', 'Expensive'],
  },
  'PC-ABS': {
    name: 'PC-ABS',
    summary: 'Blend of PC and ABS – tough and heat-resistant, easier to print than pure PC.',
    pros: ['Withstands up to about 100 °C', 'Very impact-resistant', 'Less warping than PC'],
    cons: ['Needs high temperatures', 'Smells while printing', 'Not UV-resistant'],
  },
  PA: {
    name: 'PA (nylon)',
    summary: 'For heavily stressed parts such as gears and hinges.',
    pros: ['Very tough and wear-resistant', 'Slides well', 'Withstands high loads'],
    cons: ['Absorbs moisture, must be dry', 'Difficult to print', 'Expensive'],
  },
  'PA-CF': {
    name: 'PA-CF (nylon with carbon)',
    summary: 'Nylon with carbon fibres – for highly stressed, stiff parts, even when warm.',
    pros: ['Very strong and stiff', 'Withstands much more heat than PETG or ABS', 'Wear-resistant'],
    cons: ['Must be stored and printed dry', 'Needs a hardened nozzle', 'Expensive'],
  },
  'PPA-CF': {
    name: 'PPA-CF',
    summary:
      'High-performance nylon with carbon fibres – for parts that must withstand heat and load at the same time.',
    pros: [
      'Withstands very high temperatures',
      'Extremely stiff and strong',
      'Absorbs less moisture than nylon',
    ],
    cons: [
      'Only with a hardened nozzle and heated chamber',
      'Must be dried before printing',
      'Very expensive',
    ],
  },
};

const filament = {
  materialLabel: 'Material (optional)',
  material: 'Material',
  undecided: 'No idea',
  undecidedHint: (adminName: string | null) =>
    `No problem – ${adminName ?? 'the admin'} picks a suitable material.`,
  any: 'Doesn’t matter',
  anyColor: 'any',
  other: 'Other',
  otherLabel: 'Other material',
  otherPlaceholder: 'e.g. PLA Silk, wood PLA, carbon PETG',
  pickSpool: 'Choose an existing filament spool',
  missing: 'The previously chosen filament spool is no longer in stock – material and colour stay as a wish.',
  stockUnavailable: (error: string) => `Stock not available right now: ${error}`,
  spool: 'Filament spool',
  chooseSpool: 'Choose a spool …',
  noMaterial: 'No material',
  colorLabel: 'Colour (optional)',
  colorPlaceholder: 'e.g. black',
  colorSuggestionsLabel: 'Colour suggestions',
  colorSuggestions: ['black', 'white', 'grey', 'red', 'blue'],
  inStock: (name: string) => `${name} is in stock.`,
  pros: 'Advantages',
  cons: 'Disadvantages',
  variant: {
    matte: 'Matte colour, no shine',
    silk: 'Silky, glossy colour',
    highFlow: 'Optimised for fast printing',
  },
  remaining: (grams: number) => `${grams} g left`,
  spoolFallback: 'Spool from the inventory',
  spoolPhoto: (name: string) => `Photo: ${name}`,
  approx: (text: string) => `approx. ${text}`,
};

const detail = {
  printer: 'Printer',
  copies: 'Copies',
  quantity: 'Quantity',
  material: 'Material',
  color: 'Colour',
  usage: 'Used',
  usageValue: (grams: number, cost: string | null) => `${grams} g${cost ? ` · approx. ${cost}` : ''}`,
  paperSize: 'Paper size',
  colorMode: 'Colour mode',
  duplex: 'Double-sided',
  yes: 'Yes',
  no: 'No',
  neededBy: 'Wanted by',
  lastChanged: (date: string) => `Last changed ${date}`,
  close: 'Close details',
  notFound: (id: string | undefined) => `Job #${id} not found`,
  notFoundText: 'Maybe it was withdrawn or deleted.',
  toList: 'To the list',
  by: 'by',
  description: 'Description',
  details: 'Details',
  links: 'Links',
  files: (n: number) => (n > 0 ? `Files (${n})` : 'Files'),
  noFiles: 'No files attached.',
  purgeNote: (date: string) => `The files will be deleted on ${date}, the job stays in the archive.`,
  edit: 'Edit',
  withdraw: 'Withdraw',
  lockedHint:
    'The job is no longer waiting and can therefore no longer be changed. If something should change, write to the admin in the history.',
  withdrawTitle: 'Withdraw job?',
  deleteTitle: 'Delete job?',
  deleteText: (p: { title: string; withdraw: boolean; files: number; archived: boolean }) =>
    `“${p.title}” will be ${p.withdraw ? 'removed from the queue and ' : ''}deleted permanently, together with ${
      p.files === 1 ? 'the attached file and ' : p.files > 1 ? 'all files and ' : ''
    }its history.${p.archived ? ' It also disappears from the archive. To only free up storage, delete the files instead.' : ''}`,
  withdrawn: (title: string) => `“${title}” withdrawn.`,
  deleted: (title: string) => `“${title}” deleted.`,
};

const adminJob = {
  title: 'Management',
  status: 'Status',
  statusToast: (status: string, deducted: boolean) =>
    `Status: ${status}${deducted ? ' – filament deducted' : ''}`,
  usageSaved: 'Usage saved.',
  reject: 'Reject job',
  recordUsage: 'Record usage',
  correctUsage: 'Correct usage',
  markDone: 'Mark as done',
  rejectButton: 'Reject',
  doneButton: 'Done',
  spool: 'Spool',
  remaining: (grams: number) => `${grams} g left`,
  perKg: (price: string) => ` · ${price}/kg`,
  wanted: ' · requested',
  noSpool: 'No spool from the inventory',
  inventoryMissing: 'No filament in the inventory.',
  loadingSpools: 'Loading spools …',
  grams: 'Usage in g',
  gramsPlaceholder: 'e.g. 25',
  estimatedHint: (grams: number) =>
    `Estimated from the model: approx. ${grams} g. More accurate: the figure from the slicer.`,
  slicerHint: 'Figure from the slicer. Leave empty if you do not want to record it.',
  alreadyDeducted: 'The usage has already been deducted from the inventory.',
  deduct: 'Deduct from inventory',
  deductSpool: (spool: string, grams: number) => ` (${spool}, ${grams} g left)`,
  deductPickFirst: ' – choose a spool first',
  rejectReason: (name: string | null) => `Reason for ${name}`,
  messageTo: (name: string | null) => `Message to ${name} (optional)`,
  rejectPlaceholder: 'e.g. too big for the printer – can you upload it in parts?',
  messagePlaceholder: 'e.g. it is on the shelf next to the door',
  order: (position: number | null) => `Order (place ${position})`,
  moves: {
    top: 'All the way to the front',
    up: 'One place forward',
    down: 'One place back',
    bottom: 'All the way to the back',
  },
  purgeButton: (size: string) => `Delete files now (${size})`,
  purgeAuto: (date: string) => `Otherwise automatically on ${date}.`,
  purgeTitle: 'Delete files now?',
  purgeText: (count: number, title: string) =>
    `${count === 1 ? 'The file' : `All ${count} files`} of “${title}” will be deleted permanently. The job stays in the archive with its history.`,
  purgeConfirm: 'Delete files',
  purged: (files: number, size: string) =>
    `${files} ${files === 1 ? 'file' : 'files'} deleted, ${size} freed.`,
};

const form = {
  newTitle: 'New job',
  editTitle: 'Edit job',
  printer: 'Printer',
  printerHints: { '3d': 'Parts, mounts, spare parts …', paper: 'Documents, photos, tickets …' },
  printerSwitch: 'When switching the printer, the job moves to the end of the other queue.',
  what: 'What should be printed?',
  title: 'Title',
  titlePlaceholder3d: 'e.g. mount for a bike light',
  titlePlaceholderPaper: 'e.g. job application documents',
  description: 'Description',
  descriptionHint3d:
    'What is the part for, what dimensions, what matters? The more precise, the fewer questions.',
  descriptionHintPaper: 'Which pages, how many copies, special wishes?',
  details: 'Details',
  quantity: 'Quantity',
  copies: 'Copies',
  less: 'One less',
  more: 'One more',
  files: 'Files (optional)',
  paperSize: 'Paper size',
  paperSizes: ['A4', 'A3', 'A5', 'Photo 10×15'],
  paperSizesLabel: 'Paper sizes',
  colorMode: 'Colour',
  duplex: 'Double-sided',
  neededBy: 'Wanted by (optional)',
  neededByHint: 'When do you need it at the latest?',
  removeNeededBy: 'Remove date',
  links: 'Links (optional)',
  linksHint: 'e.g. to the model on Printables, MakerWorld or Thingiverse.',
  link: (n: number) => `Link ${n}`,
  removeLink: (n: number) => `Remove link ${n}`,
  addLink: 'Another link',
  uploading: (index: number, total: number, name: string, percent: number) =>
    `Uploading file ${index} of ${total}: ${name} – ${percent} %`,
  saving: 'Saving …',
  submit: 'Submit job',
  saveChanges: 'Save changes',
  fileFailed: (name: string, error: string) => `“${name}”: ${error}`,
  partialSave: (failures: string) => `Saved, but not all files: ${failures}`,
  submitted: (position: string) => `Job submitted – ${position}.`,
  changesSaved: 'Changes saved.',
  lockedTitle: 'Can no longer be changed',
  toJob: 'To the job',
  lockedText:
    'The job is no longer waiting in the queue. If something should change, write to the admin in the job’s history.',
  titleRequired: 'Give the job a short title.',
  descriptionRequired: 'Describe what should be printed.',
  quantityInvalid: (max: number) => `Whole number from 1 to ${max}.`,
  linkInvalid: 'That is not a valid link.',
  tooManyLinks: (max: number) => `At most ${max} links.`,
};

// --- Inventory (admin section) ---

const item = {
  noLocation: 'No location',
  lowBadge: 'Running low',
  properties: 'Properties',
};

const fill = {
  label: 'Fill level',
  percent: (percent: string) => `${percent}%`,
  left: (grams: string) => `${grams} g left`,
  leftPercent: (percent: string, grams: string) => `${percent}% (${grams} g) left`,
};

const stock = {
  levels: { low: 'Low', medium: 'Medium', high: 'High' },
  gaugeLabel: (level: string) => `Estimated stock: ${level}`,
  estimate: 'Estimate stock',
  estimateFor: (name: string) => `Estimate stock of ${name}`,
};

const quantity = {
  weigh: 'Weigh',
  change: 'Change quantity',
  enter: 'Enter quantity',
  take: (n: number) => `Take ${n}`,
  add: (n: number) => `Add ${n}`,
  current: (name: string, quantity: string) => `${name} · currently ${quantity}`,
  modeLabel: 'Type of change',
  modeDelta: '± change',
  modeSet: 'Set quantity',
  negative: 'The quantity cannot be negative.',
  changePreview: (change: string) => `Change: ${change}`,
  newPreview: (quantity: string) => `New: ${quantity}`,
  newQuantity: 'New quantity',
  deltaLabel: 'Change (negative = take out)',
  deltaPlaceholder: 'e.g. -12 or 25',
  invalidNumber: 'Please enter a number, e.g. 12 or 1.5.',
  apply: 'Apply',
  undo: 'Undo',
  undone: (quantity: string) => `Undone: ${quantity}`,
  alreadyZero: (name: string) => `${name}: stock is already 0.`,
  tareMissing: 'The empty spool weight is missing for this filament.',
  levelToast: (name: string, level: string, low: boolean) =>
    `${name}: ${level}${low ? ' – buy more soon' : ''}`,
};

const filter = {
  label: 'Filter',
  quick: { all: 'All', part: 'Parts', filament: 'Filaments', low: 'Running low' },
  category: 'Category',
  removeCategory: (name: string) => `Remove category ${name}`,
  byCategory: 'Filter by category',
  allCategories: 'All categories',
  noCategories: 'No categories yet.',
  sort: 'Sort',
  sortBy: 'Sort by',
  sortCurrent: (label: string) => `Sort order: ${label}`,
  sortOrder: 'Sort order',
  sortOptions: { name: 'Name', updated: 'Recently changed', quantity: 'Stock (lowest first)' },
};

const locations = {
  itemCount: (n: number) => plural('en', n, 'item', 'items'),
  total: (count: string) => `${count} total`,
  choose: 'Choose location',
  search: 'Search location',
  listLabel: 'Locations',
  noMatch: (query: string) => `No location matches “${query}”.`,
  createNamed: (name: string) => `Create “${name}” as a new location`,
  create: 'Create new location',
  createTitle: 'New location',
  editTitle: 'Edit location',
  nameRequired: 'Please enter a name.',
  name: 'Name',
  namePlaceholder: 'e.g. Electronics box',
  parent: 'Inside',
  parentHint: 'Leave empty for a standalone location (e.g. a shelf or room).',
  noParent: '– no parent location –',
  notes: 'Note',
  notesPlaceholder: 'e.g. compartments A1–D6',
  createButton: 'Create',
};

const combobox = {
  suggestions: (label: string) => `Suggestions for ${label}`,
  toggleList: (label: string, open: boolean) => `${label}: ${open ? 'close' : 'open'} list`,
};

const colors = {
  pick: 'Pick a colour',
  custom: 'Choose your own colour',
  quick: 'Quick colours',
  hue: 'Hue',
  saturation: 'Saturation',
  lightness: 'Lightness',
  degrees: (value: number) => `${value}°`,
  percent: (value: number) => `${value}%`,
  preview: (hex: string) => `New colour: ${hex}`,
  apply: 'Apply',
  names: {
    black: 'Black',
    white: 'White',
    grey: 'Grey',
    natural: 'Natural',
    red: 'Red',
    orange: 'Orange',
    yellow: 'Yellow',
    green: 'Green',
    blue: 'Blue',
    purple: 'Purple',
    brown: 'Brown',
  },
};

const attributes = {
  namePlaceholder: 'Name, e.g. Length (mm)',
  nameLabel: 'Attribute name',
  valuePlaceholder: 'Value',
  valueFor: (key: string) => `Value for ${key || 'new attribute'}`,
  remove: (key: string) => `Remove attribute ${key}`,
  savedAs: 'Saved as',
  add: 'Add attribute',
};

const photo = {
  title: 'Photo',
  camera: 'Camera',
  gallery: 'Gallery',
  take: 'Take photo',
  choose: 'Choose photo',
  none: 'No photo yet',
  remove: 'Remove photo',
  removed: 'Photo removed.',
  saved: (size: string) => `Photo saved (${size}).`,
  shrinking: 'Shrinking photo …',
  uploading: (size: string) => `Uploading (${size}) …`,
};

const itemForm = {
  editTitle: 'Edit item',
  duplicateTitle: 'Duplicate item',
  nameHintAuto: 'Built from material, variant and colour. To make an exception, just overwrite it.',
  nameHintCustom: 'Custom name, no longer follows material, variant and colour.',
  savedNext: (name: string) => `“${name}” saved. On to the next item.`,
  properties: (category: string) => `Properties · ${category}`,
  namePlaceholderFilament: 'Built from material, variant and colour',
  namePlaceholder: 'e.g. Socket head screw M3×10',
  auto: (name: string) => `Automatic: ${name}`,
  categoryNewHint: 'New category – created when you save. Set up its fields under Inventory › Categories.',
  categoryPlaceholder: 'e.g. Screws',
  categorySuggestions: 'Category suggestions',
  location: 'Location',
  preview: 'Preview',
  noPhoto: 'No photo',
  uploadOnSave: (size: string) => `Uploaded when you save (${size}).`,
  purchase: 'Purchase',
  spoolPriceHint: 'What the whole spool cost.',
  nominalHint: 'Filament according to the package, without the spool.',
  spoolSizes: 'Common spool sizes',
  perKg: 'per kg',
  restValue: 'Rest of the spool ≈',
  weight: 'Weight',
  remainingHint: 'Or enter the empty and gross weight, then it is calculated.',
  minStock: 'Minimum stock',
  minStockFilamentHint: 'Below this the spool counts as “running low”.',
  stockMode: 'Track stock',
  count: 'Count',
  estimate: 'Estimate',
  estimatedStock: 'Estimated stock',
  estimateHint: 'For items you do not want to count. With “Low” the item shows up under “Running low”.',
  quantity: 'Quantity',
  stockValue: 'Stock ≈',
  priceHint: 'Optional. For packs: price ÷ count, e.g. €12 for 100 pcs = 0.12.',
  extras: 'More attributes',
  extrasHint: 'Everything the template does not cover, e.g. “Colour” or “Length (mm)”.',
  notesPlaceholder: 'e.g. source, use',
  saveNext: 'Save & next',
  spoolChooseBrand: 'Choose the manufacturer above, then the empty spool weight is suggested.',
  spoolUnknown: (name: string) =>
    `No empty spool weight is stored for “${name}”. Most accurate: weigh an empty spool.`,
  spoolWhich: 'Which spool? ',
  spoolListHint: 'Empty spool weight from the list, estimated. Most accurate: weigh an empty spool.',
  spoolListLabel: 'Empty spool weight from the spool list',
  rangeFrom: 'From',
  rangeTo: 'To',
  rangeFromLabel: (label: string) => `${label}, from`,
  rangeToLabel: (label: string) => `${label}, to (optional)`,
  errors: {
    number: 'Please enter a number',
    range: 'Please enter a range like 230–250, or a single number',
    color: 'Colour value like #1A1A1A',
    attributeName: 'Please enter a name',
    attributeExists: (key: string) => `“${key}” already exists`,
    nameFromFilament: 'Enter a material or colour, the name is built from them',
  },
};

const categoryForm = {
  editTitle: 'Edit category',
  notFound: (id: string) => `Category #${id} not found`,
  toList: 'Go to categories',
  maybeDeleted: 'Maybe it was deleted.',
  saved: (name: string) => `Category “${name}” saved.`,
  typePart: 'Part',
  typeFilament: 'Filament',
  basics: 'Basics',
  name: 'Name',
  fixedName: 'Built-in category – the name cannot be changed.',
  renameOne: 'Renaming also changes the category of the item in it.',
  renameMany: (n: number) => `Renaming also changes the category of the ${n} items in it.`,
  namePlaceholder: 'e.g. Cables',
  type: 'Type',
  typeLabel: 'Type:',
  typeFixed: '· fixed once created',
  filamentInfo:
    'Filament is kept in g and weighed. Nominal weight, empty spool weight and gross weight are always ' +
    'included, so they are not in the list below.',
  defaultUnit: 'Default unit',
  defaultUnitHint: 'For new items of this category.',
  units: 'Units',
  estimate: 'Estimate new items instead of counting',
  estimateHint: 'For small parts you do not count (Low / Medium / High).',
  fields: (n: number) => `Fields · ${n}`,
  fieldsHint:
    'They appear in this order when you add an item. If you remove a field, existing values stay with the ' +
    'items as further attributes.',
  addField: 'Add field',
  delete: 'Delete category',
  deleteTitle: (name: string) => `Delete “${name}”?`,
  deleteItems: (n: number) =>
    n === 1
      ? 'The item in it moves to “Other” (filament to “Filament”). Its values stay as further attributes.'
      : `The ${n} items in it move to “Other” (filament to “Filament”). Their values stay as further attributes.`,
  unused: 'No item uses this category.',
  deleted: (name: string) => `Category “${name}” deleted.`,
  placeholders: {
    text: 'optional',
    number: 'optional, e.g. 1.75',
    range: 'optional, e.g. 230–250',
    select: 'optional, e.g. one of the values',
    color: 'optional, e.g. #1A1A1A',
  },
  onCard: 'on the card',
  newField: 'New field',
  check: 'Please check',
  label: 'Label',
  labelPlaceholder: 'e.g. Length',
  kindHints: {
    select: 'Values to tap; free input stays possible.',
    color: 'Colour picker with hex value, e.g. for filament.',
    number: 'Number, with comma or point; optionally with a unit.',
    range: 'Two numbers, from and to (or just one), e.g. a temperature range; optionally with a unit.',
    text: 'Any text; values already used are suggested.',
  },
  unit: 'Unit',
  optional: 'optional',
  options: 'Choice values',
  optionsHint: 'One per line.',
  optionsPlaceholder: 'e.g.\nStainless steel A2\nBrass',
  default: 'Default',
  defaultHint: 'Already filled in for new items.',
  showOnCard: 'Show on the card',
  cardFull: (n: number) => `Already ${n} fields on the card.`,
  key: 'Key:',
  keyFixed: ' · stays fixed so existing values stay assigned',
  moveUp: 'Move field up',
  up: 'Up',
  moveDown: 'Move field down',
  down: 'Down',
  removeField: 'Remove field',
  remove: 'Remove',
  kinds: { text: 'Text', number: 'Number', range: 'Range', select: 'Choice', color: 'Colour' },
  errors: {
    labelRequired: 'Please enter a label',
    labelLetter: 'The label needs at least one letter',
  },
};

const labels = {
  title: 'Print labels',
  summary: (labels: number, pages: number) =>
    `${plural('en', labels, 'label', 'labels')} · ${plural('en', pages, 'page', 'pages')}`,
  format: 'Format',
  formats: {
    a4: { name: 'A4 sheet 70 × 37 mm', description: '24 labels (3 × 8), e.g. Avery Zweckform 3474' },
    'a4-70x36': {
      name: 'A4 sheet 70 × 36 mm',
      description: '24 labels (3 × 8), e.g. Avery Zweckform 3475 or 3490',
    },
    roll62: { name: 'Label printer 62 × 29 mm', description: 'One label per page, e.g. Brother DK-11209' },
    mini: { name: 'Mini 30 × 15 mm', description: 'Only QR code and number, one label per page' },
  },
  edgeOffset: 'Printer margin',
  edgeOffsetHint:
    'Most printers leave a strip at the edge of the page blank (about 5 mm). The content of all labels is scaled to stay out of it, so that they all look the same.',
  edgeOffsetInvalid: (max: number) => `Enter a distance from 0 to ${max} mm.`,
  keepCentered: 'Keep centred in the label',
  keepCenteredHint: 'The content of the labels at the edge of the sheet is centred, the size stays uniform.',
  contentScale: (percent: number) => `Content scaled to ${percent} %`,
  firstFree: 'First free slot',
  firstFreeHint: 'For partly used sheets: tap the slot to start with.',
  slot: (row: number, column: number) => `Row ${row}, column ${column}`,
  selection: 'Selection',
  nothingSelected: 'Nothing selected yet.',
  remove: (title: string) => `Remove ${title}`,
  items: 'Items',
  locations: 'Locations',
  localWarning: [
    'The QR codes point to ',
    ' – a phone cannot reach that. Print from the published app or set ',
    '.',
  ] as [string, string, string],
  print: 'Print / save as PDF',
  printHint:
    'In the print dialog: margins “None”, scale 100% (not “Fit to page”). In a PDF viewer: “Actual size”.',
  morePages: (n: number) => `… and ${plural('en', n, 'more page', 'more pages')}.`,
  locationNumber: (id: number) => `Location #${id}`,
  /** Short row labels on a filament label. */
  specs: { nozzle: 'Nozzle', bed: 'Bed', spool: 'Spool' },
  pickItems: 'Select items',
  pickLocations: 'Select locations',
  done: (n: number) => `Done (${n})`,
  searchPlaceholder: 'Search, e.g. “m3”',
  searchLabel: 'Search items',
  deselectMatches: 'Deselect matches',
  selectMatches: (n: number) => `Select all ${n} matches`,
};

const scan = {
  title: 'Scan',
  subtitle: 'Find an item by its label',
  httpsOnly: 'The camera only works over HTTPS (or localhost). Enter the number below by hand.',
  denied: 'No access to the camera. Allow it in the site settings of your browser.',
  noCamera: 'No camera found. Enter the number below by hand.',
  detectorFailed: 'The QR reader could not be loaded.',
  starting: 'Starting camera …',
  torchOn: 'Turn torch on',
  torchOff: 'Turn torch off',
  hint: 'Hold the QR code of a label inside the frame.',
  foreign: 'Not a label from this app',
  continue: 'Keep scanning',
  numberRequired: 'Please enter a number like 12.',
  enterNumber: 'Enter number',
  kind: 'Type',
  item: 'Item',
  location: 'Location',
  numberPlaceholder: 'e.g. 12',
  open: 'Open',
};

const categories = {
  other: 'Other',
  title: 'Categories',
  count: (n: number) => plural('en', n, 'category', 'categories'),
  new: 'New category',
  intro: 'A category defines which fields appear when you add an item and which values show on its card.',
  loading: 'Loading categories …',
  emptyTitle: 'No categories yet',
  emptyText: 'Create the first category, e.g. “Screws” with thread and length.',
  parts: 'Parts',
  filament: 'Filament',
  fields: (n: number) => plural('en', n, 'field', 'fields'),
  notCreated: 'not created yet',
  estimated: 'estimated',
  unit: (unit: string) => `Unit ${unit}`,
  builtin: 'Built-in',
};

const inventory = {
  loading: 'Loading inventory …',
  searchPlaceholder: 'Search, e.g. “m3 brass”',
  searchLabel: 'Search inventory',
  filtered: (shown: string, total: string) => `${shown} of ${total}`,
  emptyTitle: 'No items yet',
  emptyAction: 'Add first item',
  emptyText: 'Add screws, filaments and everything else to keep track.',
  emptyTextReadOnly: 'There is nothing here for you to see yet.',
  noMatchTitle: 'Nothing found',
  resetFilters: 'Reset filters',
  noMatchQuery: (query: string) => `No item matches “${query}”.`,
  noMatchFilters: 'No item matches the selected filters.',
};

const locationsPage = {
  title: 'Locations',
  tab: 'Locations',
  count: (n: number) => plural('en', n, 'location', 'locations'),
  new: 'New location',
  loading: 'Loading locations …',
  emptyTitle: 'No locations yet',
  emptyAction: 'Create first location',
  emptyText: 'Create shelves, boxes and compartments – locations can be nested as deep as you like.',
  withoutLocation: (n: number) => (n === 1 ? '1 item has no location.' : `${n} items have no location.`),
};

const locationDetail = {
  title: 'Location',
  notFound: (id: number) => `Location #${id} not found`,
  all: 'All locations',
  edit: 'Edit location',
  path: 'Path',
  addItem: 'Add item here',
  child: 'Sub-location',
  children: 'Sub-locations',
  items: (count: string) => `Items · ${count}`,
  recursive: 'incl. sub-locations',
  noItems: 'There are no items here.',
  noDirectItems: 'There are no items directly here.',
  deleteTitle: 'Delete location?',
  deleteMessage: (name: string) => `“${name}” will be deleted.`,
  notEmptyTitle: 'Location is not empty',
  understood: 'Got it',
};

const itemDetail = {
  close: 'Close detail',
  notFound: (id: string) => `Item #${id} not found`,
  toList: 'Back to list',
  maybeDeleted: 'Maybe it was deleted.',
  photoChange: 'View or change photo',
  photoAdd: 'Add photo',
  stock: 'Stock',
  stockEstimated: 'Stock (estimated)',
  min: (quantity: string) => `At least ${quantity}`,
  costs: 'Costs',
  notes: 'Notes',
  duplicate: 'Duplicate',
  meta: (id: number, category: string, created: string, updated: string) =>
    `#${id} · ${category} · created ${created} · changed ${updated}`,
  deleteTitle: 'Delete item?',
  deleteMessage: (name: string, id: number) =>
    `“${name}” will be deleted permanently. Number #${id} is never reused, so printed labels will point nowhere.`,
  spoolPrice: 'Spool price',
  priceFor: (price: string, grams: string) => `${price} for ${grams} g`,
  perKg: 'Price per kg',
  remainingValue: 'Value of the rest',
  perUnit: (unit: string) => `Price per ${unit}`,
  stockValue: 'Value of the stock',
};

const weigh = {
  title: 'Weigh spool',
  noTare:
    'No empty spool weight is stored for this spool. Without it, the remaining weight cannot be calculated ' +
    'from the gross weight.',
  addTare: 'Add empty spool weight',
  intro: 'Put the spool with its filament on the scale and enter the weight.',
  grossLabel: 'Gross weight (spool + filament)',
  grossPlaceholder: 'e.g. 812',
  invalidWeight: 'Please enter a weight in grams.',
  tare: 'Empty spool weight',
  net: 'Remaining weight',
  noNominal: 'Without a nominal weight there is no fill level in percent.',
};

const inventoryNav = {
  label: 'Sections of the inventory',
  items: 'Items',
  locations: 'Locations',
  scan: 'Scan',
  categories: 'Categories',
  labels: 'Labels',
};

const transfer = {
  title: 'Import & restore',
  loading: 'Loading status …',
  counts: 'In this app',
  locations: 'Locations',
  categories: 'Categories',
  items: 'Items',
  import: 'Import from a file',
  importIntro:
    'Takes the JSON export of the former inventory app, or an export or backup of this app. Numbers and dates stay as they are in the file, so printed QR labels keep working. Photos are not in the file; they stay where they are.',
  chooseFile: 'Choose file',
  chooseOther: 'Choose another file',
  reading: 'Reading file …',
  fileErrors: {
    not_json: 'This file is not valid JSON.',
    not_export:
      'This file is not an inventory export: it needs the lists “locations”, “categories” and “items”.',
    unreadable: 'The file could not be read.',
  },
  preview: 'What will happen',
  file: 'File',
  origins: {
    'inventory-app': 'Export of the former inventory app',
    'this-app': 'Export or backup of this app',
  },
  exportedAt: (date: string) => `from ${date}`,
  inFile: 'In the file',
  willReplace: (locations: string, categories: string, items: string) =>
    `Everything in the inventory of this app is replaced, not merged: ${locations}, ${categories} and ${items} go.`,
  willFill: 'The inventory of this app is empty; the rows of the file are taken over.',
  locationCount: (n: number) => plural('en', n, 'location', 'locations'),
  categoryCount: (n: number) => plural('en', n, 'category', 'categories'),
  itemCount: (n: number) => plural('en', n, 'item', 'items'),
  start: 'Import',
  importing: 'Importing …',
  replaceTitle: 'Replace the inventory?',
  replaceText: (locations: string, categories: string, items: string) =>
    `${locations}, ${categories} and ${items} of this app are deleted and replaced by the file. This cannot be undone – download the current state first if you are not sure.`,
  replaceConfirm: 'Replace',
  failed: 'The import did not work',
  nothingChanged: 'Nothing was changed.',
  done: 'Import finished',
  imported: (locations: string, categories: string, items: string) =>
    `Imported: ${locations}, ${categories}, ${items}.`,
  replaced: (locations: string, categories: string, items: string) =>
    `Replaced: ${locations}, ${categories}, ${items}.`,
  addedCategories: (names: string) => `Categories added because items name them: ${names}.`,
  nextIds: (items: string, locations: string) =>
    `New items get a number above ${items}, new locations above ${locations} – no number of the file is handed out again.`,
  toInventory: 'Open the inventory',
  offline: 'Offline – the import needs a connection.',
};

// --- End of the sections ---

export const en = {
  common,
  nav,
  app,
  theme,
  activity,
  jobs,
  login,
  myJobs,
  more,
  pin,
  push,
  tokens,
  bridge,
  printer,
  maintenance,
  users,
  queue,
  files,
  queueCards,
  cost,
  materials,
  filament,
  detail,
  adminJob,
  form,
  // Inventory
  item,
  fill,
  stock,
  quantity,
  filter,
  locations,
  combobox,
  colors,
  attributes,
  photo,
  itemForm,
  categoryForm,
  labels,
  scan,
  categories,
  inventory,
  inventoryNav,
  locationsPage,
  locationDetail,
  itemDetail,
  weigh,
  transfer,
};

export type UiMessages = typeof en;
