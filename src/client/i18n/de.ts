// UI texts, German in the informal form (shape of en.ts; a missing or extra key is a type error).

import type { UiMessages } from './en';
import { formatNumber, plural } from '../../shared/i18n/core';
import { ADMIN_PIN_MIN, FILE_RETENTION_DAYS, PIN_MAX, PIN_MIN } from '../../shared/jobs';

const common = {
  loading: 'Lade …',
  cancel: 'Abbrechen',
  close: 'Schließen',
  back: 'Zurück',
  save: 'Speichern',
  delete: 'Löschen',
  edit: 'Bearbeiten',
  label: 'Etikett',
  deleted: (name: string) => `„${name}“ gelöscht.`,
  yes: 'ja',
  no: 'nein',
  saving: 'Speichere …',
  checkFields: 'Bitte prüfe die markierten Felder.',
  pleaseWait: 'Bitte warten …',
  later: 'Später',
  retry: 'Erneut versuchen',
  loadFailed: 'Laden fehlgeschlagen',
  unknownError: 'Unbekannter Fehler',
  dismissMessage: 'Meldung schließen',
  admin: 'Admin',
  signedIn: 'Angemeldet',
  search: 'Suchen …',
  clearSearch: 'Suche leeren',
  offlineHint: 'Offline – Änderungen brauchen eine Verbindung.',
  networkError: 'Keine Verbindung zum Server. Bist du offline?',
  unexpectedResponse: (status: number) => `Unerwartete Antwort vom Server (HTTP ${status}).`,
} satisfies UiMessages['common'];

const nav = {
  main: 'Hauptnavigation',
  myJobs: 'Meine Aufträge',
  mine: 'Eigene',
  new: 'Neu',
  newJob: 'Neuer Auftrag',
  queue: 'Warteschlange',
  queueShort: 'Queue',
  users: 'Nutzer',
  more: 'Mehr',
  inventory: 'Inventar',
  newItem: 'Neues Teil',
} satisfies UiMessages['nav'];

const app = {
  notFoundTitle: 'Seite nicht gefunden',
  notFoundText: 'Diese Adresse gibt es in der App nicht.',
  toMyJobs: 'Zu meinen Aufträgen',
  adminOnlyTitle: 'Nur für Admins',
  adminOnlyText: 'Dieser Bereich ist für die Verwaltung der Warteschlange und des Inventars.',
  errorTitle: 'Da ist etwas schiefgegangen',
  reload: 'App neu laden',
  updateAvailable: 'Neue Version verfügbar',
  updateReload: 'Neu laden',
  offlineBanner: 'Offline – du siehst den zuletzt geladenen Stand. Ändern geht erst wieder mit Verbindung.',
  loadingJobs: 'Lade Aufträge …',
  searchJobs: 'Aufträge durchsuchen',
} satisfies UiMessages['app'];

const theme = {
  label: 'Darstellung',
  system: 'System',
  light: 'Hell',
  dark: 'Dunkel',
} satisfies UiMessages['theme'];

const activity = {
  title: 'Verlauf',
  deleteMessage: 'Nachricht löschen',
  you: 'Du',
  deletedPerson: 'Gelöschte Person',
  submitted: 'Eingereicht',
  submittedBy: (name: string | null) => `Eingereicht von ${name}`,
  loading: 'Lade Verlauf',
  loadFailed: 'Verlauf nicht geladen.',
  admin: 'dem Admin',
  messageTo: (partner: string | null) => `Nachricht an ${partner}`,
  notifiesAdmin: 'Der Admin bekommt eine Benachrichtigung.',
  notifiesUser: (name: string | null) => `${name} bekommt eine Benachrichtigung.`,
  send: 'Senden',
  deleteTitle: 'Nachricht löschen?',
  deleteText: (body: string) => `„${body}“ wird für alle entfernt.`,
} satisfies UiMessages['activity'];

const jobs = {
  nextAction: { queued: 'Druck starten', printing: 'Fertig', done: 'Abgeholt' },
  filter: { open: 'Offen', queued: 'Wartet', printing: 'Im Druck', done: 'Abholbereit', closed: 'Archiv' },
  place: (position: number) => `Platz ${position}`,
  placeOf: (position: number, total: number) => `Platz ${position} von ${total}`,
  placeShort: 'Platz',
  ofTotal: (total: number) => `von ${total}`,
  stub: {
    queued: 'Wartet',
    printing: 'Druckt',
    done: 'Fertig',
    picked_up: 'Abgeholt',
    rejected: 'Abgelehnt',
  },
  printingNow: 'Wird gerade gedruckt',
  readyNow: 'Fertig – bereit zum Abholen',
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
          ? 'Du bist als Nächstes dran'
          : 'Als Nächstes dran'
        : `${p.ahead} ${p.ahead === 1 ? 'Auftrag ist' : 'Aufträge sind'} ${p.own ? 'vor dir' : 'davor'}`;
    const printing =
      p.printing === 1
        ? ', einer wird gerade gedruckt'
        : p.printing > 1
          ? `, ${p.printing} werden gerade gedruckt`
          : '';
    const api = p.viaApi ? ' Über die API eingereicht: Neue Aufträge aus der App haben Vorrang.' : '';
    return `${p.position} beim ${p.printer}. ${ahead}${printing}.${api}`;
  },
  due: (days: number) =>
    days === 0
      ? 'heute'
      : days === 1
        ? 'morgen'
        : days > 1
          ? `in ${days} Tagen`
          : days === -1
            ? 'seit gestern überfällig'
            : `seit ${-days} Tagen überfällig`,
  dueBy: (date: string) => `bis ${date}`,
  viaApi: 'per API',
  viaApiTitle: 'Über die API eingereicht – Aufträge aus der App haben Vorrang',
  newMessages: (n: number) => (n === 1 ? '1 neue Nachricht' : `${n} neue Nachrichten`),
  statusToast: (title: string, status: string) => `„${title}“: ${status}`,
  moveUp: 'Einen Platz nach vorn',
  moveDown: 'Einen Platz nach hinten',
} satisfies UiMessages['jobs'];

const login = {
  title: 'Anmelden',
  tagline: '3D- und Papierdruck einreichen und verfolgen',
  setupTitle: 'Noch kein Zugang angelegt',
  setupBefore: 'Lege den ersten Admin im Projektordner an:',
  setupNamePlaceholder: 'Dein Name',
  setupAfter: 'Details stehen in',
  name: 'Name',
  pin: 'PIN',
  hidePin: 'PIN verbergen',
  showPin: 'PIN anzeigen',
  missing: 'Bitte Name und PIN eingeben.',
  checking: 'Prüfe …',
  submit: 'Anmelden',
  letterKeyboard: 'Tastatur mit Buchstaben',
  numberKeyboard: 'Zahlentastatur',
  footer:
    'Noch keinen Zugang? Frag den Admin. Dieses Gerät bleibt angemeldet, solange du es mindestens alle 180 Tage benutzt.',
} satisfies UiMessages['login'];

const myJobs = {
  title: 'Meine Aufträge',
  emptyTitle: 'Noch keine Aufträge',
  emptyAction: 'Ersten Auftrag einreichen',
  emptyText:
    'Beschreibe, was gedruckt werden soll, und häng Links, STL-Dateien oder Fotos an. Hier siehst du dann, wann du dran bist.',
  ready: (n: number) =>
    n === 1
      ? 'Ein Auftrag ist fertig und kann abgeholt werden.'
      : `${n} Aufträge sind fertig und können abgeholt werden.`,
  open: 'Offen',
  nothingOpen: 'Gerade nichts offen.',
  archive: 'Archiv',
  showAllArchive: (n: number) => `Alle ${n} im Archiv anzeigen`,
  greeting: (name: string, open: number) => `Hallo ${name}${open > 0 ? ` · ${open} offen` : ''}`,
  newJob: 'Neuen Auftrag einreichen',
} satisfies UiMessages['myJobs'];

const more = {
  title: 'Mehr',
  account: 'Konto',
  user: 'Nutzer',
  changePin: 'PIN ändern',
  changePinHint: 'Andere Geräte werden dabei abgemeldet',
  language: 'Sprache',
  languageDefault: (name: string) => `App-Standard (${name})`,
  languageHint: 'Gilt auf allen deinen Geräten.',
  languageSaved: (name: string) => `Sprache: ${name}`,
  logout: 'Abmelden',
  logoutHint: 'Dieses Gerät abmelden und den Offline-Speicher leeren',
  notifications: 'Benachrichtigungen',
  scripts: 'Für Skripte und KI-Agenten',
  bridge: 'Drucker',
  admin: 'Verwaltung',
  manageUsers: 'Nutzer verwalten',
  manageUsersHint: 'Zugänge anlegen, PIN zurücksetzen, sperren',
  storage: 'Speicher & Backups',
  storageHint: 'Dateien aufräumen, Backups herunterladen',
  apiDocs: 'API-Beschreibung',
  apiDocsHint: 'OpenAPI für Skripte und KI-Agenten',
  transfer: 'Import & Wiederherstellung',
  transferHint: 'Export-Datei importieren, Backup wiederherstellen',
  appearance: 'Darstellung',
  howItWorks: 'So läuft’s',
  statusHelp: {
    queued: 'Dein Auftrag steht in der Schlange. Solange kannst du ihn noch ändern oder zurückziehen.',
    printing: 'Läuft gerade auf dem Drucker.',
    done: 'Fertig gedruckt – bitte abholen.',
    picked_up: `Erledigt. Der Auftrag bleibt in deinem Archiv, angehängte Dateien werden nach ${FILE_RETENTION_DAYS} Tagen gelöscht.`,
    rejected: 'Geht so nicht. Der Verlauf sagt, warum – antworte dort, wenn du Fragen hast.',
  },
} satisfies UiMessages['more'];

const pin = {
  title: 'PIN ändern',
  description: 'Gilt sofort. Alle anderen Geräte werden abgemeldet, dieses bleibt angemeldet.',
  currentRequired: 'Bitte die aktuelle PIN eingeben.',
  nextInvalid: `Die neue PIN braucht ${PIN_MIN}–${PIN_MAX} Zeichen ohne Leerzeichen.`,
  same: 'Die neue PIN ist dieselbe wie die aktuelle.',
  mismatch: 'Die beiden Eingaben stimmen nicht überein.',
  changed: 'PIN geändert. Andere Geräte sind jetzt abgemeldet.',
  current: 'Aktuelle PIN',
  next: 'Neue PIN',
  nextHint: `${PIN_MIN}–${PIN_MAX} Zeichen. 6 Ziffern sind deutlich sicherer als 4 – und kein Geburtsdatum.`,
  adminNextInvalid: `Als Admin brauchst du ${ADMIN_PIN_MIN}–${PIN_MAX} Zeichen ohne Leerzeichen.`,
  adminNextHint: `Mindestens ${ADMIN_PIN_MIN} Zeichen, weil Admins das Inventar und alle Aufträge erreichen. Buchstaben sind erlaubt – ein Passwort ist sicherer als nur Ziffern.`,
  repeat: 'Neue PIN wiederholen',
  hide: 'PINs verbergen',
  show: 'PINs anzeigen',
  saving: 'Speichere …',
  submit: 'PIN ändern',
} satisfies UiMessages['pin'];

const push = {
  title: 'Benachrichtigungen',
  state: {
    unsupported: 'Dieser Browser kann keine Benachrichtigungen empfangen.',
    'ios-install':
      'Auf dem iPhone gehen Benachrichtigungen nur in der installierten App: Teilen → „Zum Home-Bildschirm“, dann von dort öffnen.',
    'no-worker':
      'Die App ist noch nicht vollständig geladen. Lade die Seite neu und versuch es dann noch einmal.',
    denied: 'Benachrichtigungen sind für diese Seite blockiert. Erlaube sie in den Browser-Einstellungen.',
    off: 'Erfahre sofort, wenn dein Auftrag gedruckt wird, fertig ist oder jemand schreibt.',
    on: 'An auf diesem Gerät. Du bekommst Bescheid bei Statuswechseln und neuen Nachrichten.',
  },
  checking: 'Prüfe …',
  adminToo: ' Als Admin auch bei neuen Aufträgen.',
  switchLabel: 'Benachrichtigungen auf diesem Gerät',
  testSent: 'Testnachricht verschickt.',
  testFailed: 'Keine Nachricht zugestellt. Schalte die Benachrichtigungen aus und wieder ein.',
  failed: (message: string) => `Benachrichtigungen: ${message}`,
  sendTest: 'Testnachricht schicken',
  bannerIosTitle: 'Benachrichtigungen aufs iPhone?',
  bannerTitle: 'Bescheid bekommen, wenn’s fertig ist?',
  bannerIosText: 'Installier die App: Teilen → „Zum Home-Bildschirm“. Dann unter „Mehr“ einschalten.',
  bannerText: 'Eine Benachrichtigung, wenn dein Auftrag gedruckt wird, fertig ist oder jemand schreibt.',
  enable: 'Einschalten',
  hideHint: 'Hinweis ausblenden',
} satisfies UiMessages['push'];

const tokens = {
  title: 'API-Tokens',
  intro:
    'Für Skripte und KI-Agenten: Aufträge einreichen und abfragen ohne PIN. So eingereichte Aufträge sind nachrangig – Aufträge aus der App kommen vorher dran.',
  new: 'Neu',
  lastUsed: (relative: string) => `zuletzt ${relative}`,
  neverUsed: 'noch nie benutzt',
  revokeLabel: (name: string) => `Token ${name} widerrufen`,
  createdTitle: 'Token angelegt',
  newTitle: 'Neues API-Token',
  revokeTitle: 'Token widerrufen?',
  revokeText: (name: string) => `Skripte, die „${name}“ nutzen, haben danach keinen Zugriff mehr.`,
  revoke: 'Widerrufen',
  purpose: 'Wofür?',
  purposePlaceholder: 'z. B. Claude, Slicer-Skript',
  purposeHint: 'Nur zum Wiedererkennen. Das Token darf alles, was du darfst.',
  create: 'Token anlegen',
  copied: 'Kopiert.',
  copyFailed: 'Kopieren ging nicht – bitte von Hand markieren.',
  showOnceBefore: 'Kopier das Token jetzt. Es wird ',
  showOnceStrong: 'nur dieses eine Mal',
  showOnceAfter: ' angezeigt.',
  copy: 'Token kopieren',
  example: 'Beispiel und API-Beschreibung',
  docsBefore: 'Alle Endpunkte stehen in der',
  docsLink: 'OpenAPI-Beschreibung',
  docsAfter: '. KI-Agenten können sie direkt lesen.',
} satisfies UiMessages['tokens'];

const bridge = {
  title: 'Drucker-Bridge',
  intro:
    'Die Bridge auf dem Heimserver verbindet die App mit dem Drucker. Dein Browser spricht direkt mit ihr; Adresse und Token bleiben auf diesem Gerät.',
  notConfigured: 'Auf diesem Gerät noch nicht eingerichtet.',
  url: 'Adresse der Bridge',
  urlPlaceholder: 'https://bridge.example.net',
  urlHint:
    'Die HTTPS-Adresse der Bridge in deinem privaten Netz (VPN). Einfaches http nur für diesen Computer.',
  token: 'Bridge-Token',
  tokenHint:
    'Der Admin-Token aus der Konfiguration der Bridge (ADMIN_TOKEN). Er bleibt auf diesem Gerät und geht nie an den Server der App.',
  tokenStored: 'auf diesem Gerät gespeichert',
  showToken: 'Token zeigen',
  hideToken: 'Token verbergen',
  setUp: 'Einrichten',
  change: 'Ändern',
  save: 'Auf diesem Gerät speichern',
  saved: 'Bridge auf diesem Gerät gespeichert.',
  saveFailed: 'Dieses Gerät kann es nicht speichern (privater Modus?).',
  remove: 'Entfernen',
  removeTitle: 'Bridge von diesem Gerät entfernen?',
  removeText:
    'Adresse und Token werden von diesem Gerät gelöscht. Die Bridge selbst bleibt, wie sie ist. Beim Abmelden werden sie ebenfalls entfernt.',
  removed: 'Bridge von diesem Gerät entfernt.',
  test: 'Verbindung testen',
  testing: 'Teste …',
  connected: (version: string) => `Verbunden – Bridge-Version ${version}.`,
  mockHardware: 'Sie läuft mit simulierter Hardware (MOCK_HARDWARE).',
  urlErrors: {
    empty: 'Bitte gib die Adresse der Bridge ein.',
    invalid: 'Das ist keine gültige Adresse. Beispiel: https://bridge.example.net',
    scheme: 'Die Adresse muss mit https:// beginnen (http:// nur für diesen Computer).',
    credentials: 'Die Adresse darf keinen Benutzernamen und kein Passwort enthalten.',
    query: 'Die Adresse darf kein ? und kein # enthalten.',
    same_origin: 'Das ist die Adresse dieser App, nicht die der Bridge.',
  },
  tokenErrors: {
    empty: 'Bitte gib den Token ein.',
    spaces: 'Der Token enthält Leerzeichen – kopiere ihn noch einmal.',
    short: 'Zu kurz: Bridge-Tokens haben mindestens 32 Zeichen.',
  },
  status: {
    unconfigured: 'Nicht eingerichtet',
    checking: 'Prüfe',
    connected: 'Verbunden',
    token: 'Token abgelehnt',
    unreachable: 'Nicht erreichbar',
  },
  short: 'Bridge',
  statusLabel: (status: string) => `Drucker-Bridge: ${status}`,
  errors: {
    network: 'Die Bridge ist nicht erreichbar.',
    timeout: 'Die Bridge hat nicht rechtzeitig geantwortet.',
    unauthorized: 'Die Bridge hat den Token abgelehnt.',
    forbidden: 'Die Bridge nimmt diesen Token hier nicht an.',
    invalidResponse: (status: number) =>
      status
        ? `Unter der Adresse hat nicht die Bridge geantwortet (HTTP ${status}).`
        : 'Unter der Adresse hat nicht die Bridge geantwortet.',
    http: (status: number) => `Die Bridge meldet einen Fehler (HTTP ${status}).`,
    unknown: 'Der Verbindungstest ist fehlgeschlagen.',
  },
  hints: {
    network:
      'Ist dieses Gerät im privaten Netz (VPN, z. B. deinem Tailnet) der Bridge, und stimmt die Adresse?',
    origin: (origin: string) =>
      `Die Bridge antwortet dieser App nur, wenn ${origin} in ihren APP_ORIGINS steht.`,
    certificate:
      'Öffne die Adresse einmal im Browser: Eine Zertifikatswarnung heißt, dass die Bridge ein gültiges HTTPS-Zertifikat braucht.',
    running: 'Ist der Heimserver an und läuft die Bridge?',
    token: 'Kopiere den Admin-Token noch einmal aus der Konfiguration der Bridge (ADMIN_TOKEN).',
    adminToken: 'Nimm den Admin-Token, nicht den des Panels oder des Slicers.',
    address: 'Prüfe die Adresse: Sie sollte auf die Bridge selbst zeigen.',
    serverMessage: (message: string) => `Die Bridge sagt: ${message}`,
  },
} satisfies UiMessages['bridge'];

const maintenance = {
  title: 'Speicher & Backups',
  files: 'Dateien',
  fileCount: (n: number) => `${formatNumber(n, 'de')} ${n === 1 ? 'Datei' : 'Dateien'}`,
  expiredFiles: (n: number) =>
    `${formatNumber(n, 'de')} ${n === 1 ? 'abgelaufene Datei' : 'abgelaufene Dateien'}`,
  retention: (days: number) =>
    `Dateien abgeholter und abgelehnter Aufträge werden nach ${days} Tagen automatisch gelöscht (jede Nacht). Die Aufträge bleiben im Archiv.`,
  purgeButton: (files: string, size: string) => `${files} jetzt löschen (${size})`,
  backups: 'Backups',
  backupNow: 'Jetzt sichern',
  backupCreated: 'Backup angelegt.',
  backupInfo:
    'Jeden Sonntag automatisch, die letzten 5 bleiben. Enthalten: Nutzer (ohne PINs), Aufträge, Verlauf und das Inventar – keine Dateien oder Fotos.',
  noBackups: 'Noch keine Backups.',
  download: 'Herunterladen',
  exportJson: 'Aktuellen Stand als JSON herunterladen',
  purgeTitle: 'Abgelaufene Dateien löschen?',
  purgeText: 'Die Dateien werden endgültig gelöscht; die Aufträge bleiben im Archiv.',
  purged: (files: string, size: string) => `${files} gelöscht, ${size} frei.`,
} satisfies UiMessages['maintenance'];

const users = {
  title: 'Nutzer',
  activeCount: (n: number) => `${n} aktiv`,
  new: 'Neu',
  loading: 'Lade Nutzer …',
  empty: 'Noch keine Nutzer',
  intro:
    'Leg für jede Person einen Zugang mit Name und PIN an und gib ihn weiter. Jede Person sieht nur ihre eigenen Aufträge; Admins sehen alles. Berechtigungen öffnen einzelnen Personen das Inventar (nur lesen) oder API-Tokens.',
  you: '(du)',
  deactivated: 'Deaktiviert',
  summary: (open: number, total: number) => `${open} offen · ${total} gesamt`,
  lastLogin: (relative: string) => `zuletzt angemeldet ${relative}`,
  neverLoggedIn: 'noch nie angemeldet',
  newUser: 'Neuer Nutzer',
  createdText: 'Der Zugang ist angelegt.',
  pinSavedText: 'Die neue PIN ist gespeichert.',
  passOnBefore: ' Gib diese Daten an ',
  passOnAfter: ' weiter – die PIN wird nur jetzt angezeigt.',
  address: 'Adresse',
  name: 'Name',
  pin: 'PIN',
  credentialsText: (app: string, address: string, name: string, pin: string) =>
    `${app}: ${address}\nName: ${name}\nPIN: ${pin}`,
  credentialsCopied: 'Zugangsdaten kopiert.',
  copyFailed: 'Kopieren hat nicht geklappt – bitte abschreiben.',
  copyCredentials: 'Zugangsdaten kopieren',
  hidePin: 'PIN verbergen',
  showPin: 'PIN anzeigen',
  random: 'Zufall',
  role: 'Rolle',
  roleUser: 'Nutzer',
  roleAdmin: 'Admin',
  done: 'Fertig',
  nameRequired: 'Bitte einen Namen eingeben.',
  pinLength: `Die PIN braucht ${PIN_MIN}–${PIN_MAX} Zeichen.`,
  adminPinLength: `Admins brauchen eine PIN oder ein Passwort mit ${ADMIN_PIN_MIN}–${PIN_MAX} Zeichen.`,
  adminPinRequired: `Wer Admin wird, braucht eine neue PIN oder ein Passwort mit mindestens ${ADMIN_PIN_MIN} Zeichen.`,
  saved: (name: string) => `„${name}“ gespeichert.`,
  nameHint: 'Damit meldet sich die Person an. Groß-/Kleinschreibung egal.',
  newPin: 'Neue PIN (leer = unverändert)',
  newPinHint: 'Eine neue PIN meldet alle Geräte der Person ab.',
  pinHint: '6 Ziffern sind ein guter Kompromiss.',
  adminPinHint: `Admins brauchen mindestens ${ADMIN_PIN_MIN} Zeichen. Buchstaben sind erlaubt.`,
  adminNewPinHint: `Für Admins mindestens ${ADMIN_PIN_MIN} Zeichen. Eine neue PIN meldet alle Geräte der Person ab.`,
  newPinForAdmin: 'Neue PIN (nötig für die Admin-Rolle)',
  ownRole: 'Deine eigene Rolle kannst du nicht ändern.',
  adminRoleHint: 'Sieht und verwaltet alle Aufträge und Nutzer.',
  userRoleHint: 'Sieht nur die eigenen Aufträge und was die Berechtigungen unten erlauben.',
  permissions: 'Berechtigungen',
  permissionLabels: {
    'inventory.part': 'Inventar: Bauteile',
    'inventory.filament': 'Inventar: Filamente',
    api_tokens: 'API-Tokens',
  },
  permissionHints: {
    'inventory.part': 'Sieht die Bauteile im Inventar (nur lesen).',
    'inventory.filament': 'Sieht die Filamentspulen im Inventar (nur lesen).',
    api_tokens: 'Darf eigene Tokens für Skripte und KI-Agenten anlegen.',
  },
  adminHasAllPermissions: 'Admins haben alle Berechtigungen.',
  tokensWillBeDeleted: 'Beim Speichern werden die API-Tokens dieser Person gelöscht.',
  permissionBadgeInventory: 'Inventar',
  permissionBadgeTokens: 'API',
  active: 'Aktiv',
  activeHint: 'Kann sich anmelden. Antippen zum Sperren.',
  deactivatedHint: 'Kann sich nicht anmelden; Aufträge bleiben.',
  create: 'Zugang anlegen',
  deleteUser: 'Nutzer löschen',
  deleteTitle: (name: string) => `${name} löschen?`,
  deleteBefore: 'Löscht den Zugang',
  deleteJobs: (n: number) => `alle ${n} ${n === 1 ? 'Auftrag' : 'Aufträge'} samt Dateien`,
  deleteAnd: 'und',
  deleteAfter: ' endgültig. Zum vorübergehenden Sperren besser „Deaktiviert“ wählen.',
  deleteConfirm: 'Endgültig löschen',
  deleted: (name: string) => `„${name}“ gelöscht.`,
} satisfies UiMessages['users'];

const queue = {
  subtitle: (waiting: number, printing: number) => `${waiting} warten · ${printing} im Druck`,
  nothingFound: 'Nichts gefunden',
  noJobs: 'Keine Aufträge',
  resetFilters: 'Filter zurücksetzen',
  noMatch: (q: string) => `Kein Auftrag passt zu „${q}“.`,
  nothingToDo: 'In dieser Ansicht gibt es gerade nichts zu tun.',
  printer: 'Drucker',
  all: 'Alle',
  search: 'Suchen: Titel, Name, Datei …',
  status: 'Status',
} satisfies UiMessages['queue'];

const files = {
  download: 'Herunterladen',
  downloadSize: (size: string) => `Herunterladen (${size})`,
  photo: 'Foto',
  showPhoto: (name: string) => `Foto ${name} groß anzeigen`,
  preview: '3D-Vorschau',
  previewOf: (name: string) => `3D-Vorschau von ${name}`,
  deletedOn: (date: string) => `gelöscht am ${date}`,
  solid: 'massiv',
  rotateHint: 'Mit einem Finger drehen, mit zwei zoomen',
  noPreview: 'Für dieses Format gibt es keine Vorschau.',
  loadingModel: 'Lade Modell …',
  loadingViewer: 'Lade 3D-Ansicht …',
  modelLoadFailed: 'Das Modell ließ sich nicht laden.',
  modelUnreadable: 'Das Modell lässt sich nicht anzeigen. Herunterladen geht trotzdem.',
  noWebgl: 'Dein Browser kann keine 3D-Grafik (WebGL) anzeigen.',
  viewerLabel: '3D-Ansicht des Modells. Mit einem Finger drehen, mit zwei zoomen.',
  tooMany: (max: number, free: number) => `Höchstens ${max} Dateien je Auftrag – noch ${free} frei.`,
  shrinkingPhoto: 'Verkleinere Foto …',
  shrinkingPhotoOf: (i: number, n: number) => `Verkleinere Foto ${i} von ${n} …`,
  checkingModel: 'Prüfe Modell …',
  checkingModelOf: (i: number, n: number) => `Prüfe Modell ${i} von ${n} …`,
  allowed: (name: string, extensions: string) => `„${name}“: erlaubt sind ${extensions}.`,
  tooLarge: (name: string, max: string) => `„${name}“ ist größer als ${max}.`,
  empty: (name: string) => `„${name}“ ist leer.`,
  failed: (name: string, reason: string | null) =>
    `„${name}“: ${reason ?? 'konnte nicht verarbeitet werden.'}`,
  choose: (kind: string) => `${kind} auswählen`,
  limits: (model: string, pdf: string) =>
    `3D-Modelle (STL, 3MF, OBJ, STEP) bis ${model}, PDFs bis ${pdf}. Fotos werden automatisch verkleinert.`,
  removedOnSave: 'wird beim Speichern entfernt',
  keep: (name: string) => `${name} behalten`,
  remove: (name: string) => `${name} entfernen`,
  newFile: 'neu',
  photoConvertFailed: 'Das Foto konnte nicht umgewandelt werden.',
  photoFormatUnsupported: 'Dieses Bildformat kann der Browser nicht lesen.',
  photoProcessFailed: 'Das Foto konnte nicht verarbeitet werden.',
  photoTooLarge: 'Das Foto ist auch stark verkleinert noch zu groß.',
} satisfies UiMessages['files'];

const queueCards = {
  waiting: (n: number) => (n === 1 ? 'wartet' : 'warten'),
  printing: (n: number) => `${n} im Druck`,
  idle: 'Drucker frei',
} satisfies UiMessages['queueCards'];

const cost = {
  title: 'Was kostet das?',
  weight: (grams: string) => `Modell ca. ${grams}`,
  forRequest: (n: number) => `Für ${n} Stück`,
  per10g: 'Preis für 10 g Filament',
  fromModel: (n: number) => `Geschätzt aus dem Modell mit üblicher Füllung, für ${n} Stück.`,
  noModel: 'Mit einem 3D-Modell schätzen wir das ganze Teil.',
  sources: 'Preise: die Spulen im Vorrat, sonst typischer Marktpreis.',
  waiting: (n: number) => (n === 1 ? '1 wartet' : `${n} warten`),
  per10gValue: (price: string) => `${price} / 10 g`,
} satisfies UiMessages['cost'];

const materials = {
  PLA: {
    name: 'PLA',
    summary: 'Der Standard für Deko, Prototypen und Teile für drinnen.',
    pros: ['Einfach und präzise zu drucken', 'Viele Farben, günstig', 'Riecht kaum'],
    cons: ['Wird ab ca. 55 °C weich (Auto, Sonne)', 'Eher spröde', 'Nicht für draußen'],
  },
  'PLA-CF': {
    name: 'PLA-CF',
    summary: 'PLA mit Carbonfasern – steif, maßhaltig und mit edler matter Oberfläche.',
    pros: ['Sehr steif und formstabil', 'Matte, technische Optik', 'Druckt fast so einfach wie PLA'],
    cons: ['Spröder als normales PLA', 'Wird wie PLA ab ca. 55 °C weich', 'Braucht eine gehärtete Düse'],
  },
  PETG: {
    name: 'PETG',
    summary: 'Zäh und robust – gut für Funktionsteile und Halterungen.',
    pros: ['Schlagfest, biegt statt zu brechen', 'Hält bis ca. 75 °C', 'Wasser- und chemikalienbeständig'],
    cons: ['Zieht leicht Fäden', 'Oberfläche weniger fein als PLA'],
  },
  'PETG-CF': {
    name: 'PETG-CF',
    summary: 'PETG mit Carbonfasern – steife Funktionsteile mit matter Oberfläche.',
    pros: ['Steifer als PETG, kaum Fäden', 'Hält bis ca. 75 °C', 'Matte, technische Optik'],
    cons: ['Weniger zäh als normales PETG', 'Braucht eine gehärtete Düse', 'Teurer'],
  },
  PCTG: {
    name: 'PCTG',
    summary: 'Verwandt mit PETG (kein PC), aber zäher – für robuste und auch klare, transparente Teile.',
    pros: [
      'Schlagzäher als PETG',
      'Glänzend, transparente Farben sehr klar',
      'Wenig Verzug, einfach zu drucken',
    ],
    cons: ['Hält nur bis ca. 70 °C', 'Zieht leicht Fäden', 'Teurer als PETG'],
  },
  TPU: {
    name: 'TPU (flexibel)',
    summary: 'Gummiartig – für Puffer, Dichtungen, Griffe und Hüllen.',
    pros: ['Flexibel und dämpfend', 'Sehr abriebfest', 'Rutschfest'],
    cons: ['Druckt langsam', 'Feine Details schwierig', 'Teurer'],
  },
  ASA: {
    name: 'ASA',
    summary: 'Wetterfest – die Wahl für Teile, die draußen bleiben.',
    pros: ['UV- und wetterbeständig', 'Hält bis ca. 95 °C', 'Matte, schöne Oberfläche'],
    cons: ['Verzieht sich bei großen Teilen', 'Dämpfe beim Drucken', 'Teurer'],
  },
  'ASA-CF': {
    name: 'ASA-CF',
    summary: 'ASA mit Carbonfasern – wetterfest und besonders steif, für Teile im Freien.',
    pros: ['UV- und wetterbeständig', 'Sehr steif, verzieht weniger als ASA', 'Matte, technische Optik'],
    cons: ['Braucht eine gehärtete Düse', 'Dämpfe beim Drucken', 'Teuer'],
  },
  ABS: {
    name: 'ABS',
    summary: 'Hitzebeständig und gut nachzubearbeiten.',
    pros: ['Hält bis ca. 95 °C', 'Lässt sich schleifen und kleben', 'Zäh'],
    cons: ['Verzieht sich leicht', 'Riecht beim Drucken', 'Nicht UV-beständig'],
  },
  PC: {
    name: 'PC',
    summary: 'Sehr fest und hitzebeständig – für technische Teile.',
    pros: ['Hält bis ca. 110 °C', 'Sehr schlagzäh', 'Formstabil'],
    cons: ['Braucht hohe Temperaturen', 'Verzieht stark', 'Teuer'],
  },
  'PC-ABS': {
    name: 'PC-ABS',
    summary: 'Mischung aus PC und ABS – zäh und hitzebeständig, leichter zu drucken als reines PC.',
    pros: ['Hält bis ca. 100 °C', 'Sehr schlagzäh', 'Weniger Verzug als PC'],
    cons: ['Braucht hohe Temperaturen', 'Riecht beim Drucken', 'Nicht UV-beständig'],
  },
  PA: {
    name: 'PA (Nylon)',
    summary: 'Für stark beanspruchte Teile wie Zahnräder und Scharniere.',
    pros: ['Sehr zäh und verschleißfest', 'Gleitet gut', 'Hält hohe Last aus'],
    cons: ['Zieht Feuchtigkeit, muss trocken sein', 'Schwierig zu drucken', 'Teuer'],
  },
  'PA-CF': {
    name: 'PA-CF (Nylon mit Carbon)',
    summary: 'Nylon mit Carbonfasern – für hoch belastete, steife Teile, auch bei Wärme.',
    pros: ['Sehr fest und steif', 'Hält deutlich mehr Hitze aus als PETG oder ABS', 'Verschleißfest'],
    cons: ['Muss trocken gelagert und gedruckt werden', 'Braucht eine gehärtete Düse', 'Teuer'],
  },
  'PPA-CF': {
    name: 'PPA-CF',
    summary:
      'Hochleistungs-Nylon mit Carbonfasern – für Teile, die Hitze und Last zugleich aushalten müssen.',
    pros: [
      'Hält sehr hohe Temperaturen aus',
      'Extrem steif und fest',
      'Nimmt weniger Feuchtigkeit auf als Nylon',
    ],
    cons: [
      'Nur mit gehärteter Düse und beheiztem Bauraum',
      'Muss vor dem Druck getrocknet werden',
      'Sehr teuer',
    ],
  },
} satisfies UiMessages['materials'];

const filament = {
  materialLabel: 'Material (optional)',
  material: 'Material',
  undecided: 'Keine Ahnung',
  undecidedHint: (adminName: string | null) =>
    `Kein Problem – ${adminName ?? 'der Admin'} sucht ein passendes Material aus.`,
  any: 'Egal',
  anyColor: 'egal',
  other: 'Anderes',
  otherLabel: 'Anderes Material',
  otherPlaceholder: 'z. B. PLA Silk, Holz-PLA, Carbon-PETG',
  pickSpool: 'Vorhandene Filamentrolle wählen',
  missing:
    'Die bisher gewählte Filamentrolle ist nicht mehr vorrätig – Material und Farbe bleiben als Wunsch stehen.',
  stockUnavailable: (error: string) => `Vorrat gerade nicht abrufbar: ${error}`,
  spool: 'Filamentrolle',
  chooseSpool: 'Rolle auswählen …',
  noMaterial: 'Ohne Material',
  colorLabel: 'Farbe (optional)',
  colorPlaceholder: 'z. B. Schwarz',
  colorSuggestionsLabel: 'Farb-Vorschläge',
  colorSuggestions: ['Schwarz', 'Weiß', 'Grau', 'Rot', 'Blau'],
  inStock: (name: string) => `${name} ist im Vorrat.`,
  pros: 'Vorteile',
  cons: 'Nachteile',
  variant: {
    matte: 'Matte Farbe, glänzt nicht',
    silk: 'Seidig glänzende Farbe',
    highFlow: 'Für schnelles Drucken optimiert',
  },
  remaining: (grams: number) => `${grams} g übrig`,
  spoolFallback: 'Spule aus dem Inventar',
  spoolPhoto: (name: string) => `Foto: ${name}`,
  approx: (text: string) => `ca. ${text}`,
} satisfies UiMessages['filament'];

const detail = {
  printer: 'Drucker',
  copies: 'Kopien',
  quantity: 'Anzahl',
  material: 'Material',
  color: 'Farbe',
  usage: 'Verbrauch',
  usageValue: (grams: number, cost: string | null) => `${grams} g${cost ? ` · ca. ${cost}` : ''}`,
  paperSize: 'Format',
  colorMode: 'Druck',
  duplex: 'Beidseitig',
  yes: 'Ja',
  no: 'Nein',
  neededBy: 'Wunschtermin',
  lastChanged: (date: string) => `Zuletzt geändert ${date}`,
  close: 'Detail schließen',
  notFound: (id: string | undefined) => `Auftrag #${id} nicht gefunden`,
  notFoundText: 'Vielleicht wurde er zurückgezogen oder gelöscht.',
  toList: 'Zur Liste',
  by: 'von',
  description: 'Beschreibung',
  details: 'Details',
  links: 'Links',
  files: (n: number) => (n > 0 ? `Dateien (${n})` : 'Dateien'),
  noFiles: 'Keine Dateien angehängt.',
  purgeNote: (date: string) => `Die Dateien werden am ${date} gelöscht, der Auftrag bleibt im Archiv.`,
  edit: 'Bearbeiten',
  withdraw: 'Zurückziehen',
  lockedHint:
    'Der Auftrag wartet nicht mehr und lässt sich deshalb nicht mehr ändern. Wenn sich etwas ändern soll, schreib dem Admin im Verlauf.',
  withdrawTitle: 'Auftrag zurückziehen?',
  deleteTitle: 'Auftrag löschen?',
  deleteText: (p: { title: string; withdraw: boolean; files: number; archived: boolean }) =>
    `„${p.title}“ wird${p.withdraw ? ' aus der Warteschlange genommen und' : ''} endgültig gelöscht, samt ${
      p.files === 1 ? 'der angehängten Datei und ' : p.files > 1 ? 'aller Dateien und ' : ''
    }Verlauf.${p.archived ? ' Er verschwindet auch aus dem Archiv. Um nur Speicher freizugeben, lösch besser die Dateien.' : ''}`,
  withdrawn: (title: string) => `„${title}“ zurückgezogen.`,
  deleted: (title: string) => `„${title}“ gelöscht.`,
} satisfies UiMessages['detail'];

const adminJob = {
  title: 'Verwaltung',
  status: 'Status',
  statusToast: (status: string, deducted: boolean) =>
    `Status: ${status}${deducted ? ' – Filament abgezogen' : ''}`,
  usageSaved: 'Verbrauch gespeichert.',
  reject: 'Auftrag ablehnen',
  recordUsage: 'Verbrauch erfassen',
  correctUsage: 'Verbrauch korrigieren',
  markDone: 'Fertigmelden',
  rejectButton: 'Ablehnen',
  doneButton: 'Fertig',
  spool: 'Spule',
  remaining: (grams: number) => `${grams} g übrig`,
  perKg: (price: string) => ` · ${price}/kg`,
  wanted: ' · gewünscht',
  noSpool: 'Keine Spule aus dem Inventar',
  inventoryMissing: 'Kein Filament im Inventar.',
  loadingSpools: 'Lade Spulen …',
  grams: 'Verbrauch in g',
  gramsPlaceholder: 'z. B. 25',
  estimatedHint: (grams: number) =>
    `Geschätzt aus dem Modell: ca. ${grams} g. Genauer: Angabe aus dem Slicer.`,
  slicerHint: 'Angabe aus dem Slicer. Leer lassen, wenn du es nicht erfassen willst.',
  alreadyDeducted: 'Der Verbrauch wurde schon vom Inventar abgezogen.',
  deduct: 'Vom Inventar abziehen',
  deductSpool: (spool: string, grams: number) => ` (${spool}, noch ${grams} g)`,
  deductPickFirst: ' – erst Spule wählen',
  rejectReason: (name: string | null) => `Begründung für ${name}`,
  messageTo: (name: string | null) => `Nachricht an ${name} (optional)`,
  rejectPlaceholder: 'z. B. zu groß für den Drucker – kannst du es geteilt hochladen?',
  messagePlaceholder: 'z. B. liegt im Regal neben der Tür',
  order: (position: number | null) => `Reihenfolge (Platz ${position})`,
  moves: {
    top: 'Ganz nach vorn',
    up: 'Einen Platz vor',
    down: 'Einen Platz zurück',
    bottom: 'Ganz nach hinten',
  },
  purgeButton: (size: string) => `Dateien jetzt löschen (${size})`,
  purgeAuto: (date: string) => `Sonst automatisch am ${date}.`,
  purgeTitle: 'Dateien jetzt löschen?',
  purgeText: (count: number, title: string) =>
    `${count === 1 ? 'Die Datei' : `Alle ${count} Dateien`} von „${title}“ werden endgültig gelöscht. Der Auftrag bleibt mit Verlauf im Archiv.`,
  purgeConfirm: 'Dateien löschen',
  purged: (files: number, size: string) =>
    `${files} ${files === 1 ? 'Datei' : 'Dateien'} gelöscht, ${size} frei.`,
} satisfies UiMessages['adminJob'];

const form = {
  newTitle: 'Neuer Auftrag',
  editTitle: 'Auftrag bearbeiten',
  printer: 'Drucker',
  printerHints: { '3d': 'Teile, Halter, Ersatzteile …', paper: 'Dokumente, Fotos, Tickets …' },
  printerSwitch: 'Beim Wechsel des Druckers kommt der Auftrag ans Ende der anderen Warteschlange.',
  what: 'Was soll gedruckt werden?',
  title: 'Titel',
  titlePlaceholder3d: 'z. B. Halterung für Fahrradlicht',
  titlePlaceholderPaper: 'z. B. Bewerbungsunterlagen',
  description: 'Beschreibung',
  descriptionHint3d:
    'Wofür ist das Teil, welche Maße, worauf kommt es an? Je genauer, desto weniger Rückfragen.',
  descriptionHintPaper: 'Welche Seiten, wie viele Exemplare, besondere Wünsche?',
  details: 'Details',
  quantity: 'Anzahl',
  copies: 'Kopien',
  less: 'Eins weniger',
  more: 'Eins mehr',
  files: 'Dateien (optional)',
  paperSize: 'Format',
  paperSizes: ['A4', 'A3', 'A5', 'Foto 10×15'],
  paperSizesLabel: 'Formate',
  colorMode: 'Farbe',
  duplex: 'Beidseitig',
  neededBy: 'Wunschtermin (optional)',
  neededByHint: 'Bis wann brauchst du es spätestens?',
  removeNeededBy: 'Wunschtermin entfernen',
  links: 'Links (optional)',
  linksHint: 'z. B. zum Modell auf Printables, MakerWorld oder Thingiverse.',
  link: (n: number) => `Link ${n}`,
  removeLink: (n: number) => `Link ${n} entfernen`,
  addLink: 'Weiteren Link',
  uploading: (index: number, total: number, name: string, percent: number) =>
    `Lade Datei ${index} von ${total} hoch: ${name} – ${percent} %`,
  saving: 'Speichere …',
  submit: 'Auftrag einreichen',
  saveChanges: 'Änderungen speichern',
  fileFailed: (name: string, error: string) => `„${name}“: ${error}`,
  partialSave: (failures: string) => `Gespeichert, aber nicht alle Dateien: ${failures}`,
  submitted: (position: string) => `Auftrag eingereicht – ${position}.`,
  changesSaved: 'Änderungen gespeichert.',
  lockedTitle: 'Nicht mehr änderbar',
  toJob: 'Zum Auftrag',
  lockedText:
    'Der Auftrag wartet nicht mehr in der Schlange. Wenn sich etwas ändern soll, schreib dem Admin im Verlauf des Auftrags.',
  titleRequired: 'Gib dem Auftrag einen kurzen Titel.',
  descriptionRequired: 'Beschreibe, was gedruckt werden soll.',
  quantityInvalid: (max: number) => `Ganze Zahl von 1 bis ${max}.`,
  linkInvalid: 'Das ist kein gültiger Link.',
  tooManyLinks: (max: number) => `Höchstens ${max} Links.`,
} satisfies UiMessages['form'];

// --- Inventory (admin section) ---

const item = {
  noLocation: 'Kein Lagerort',
  lowBadge: 'Bald leer',
  properties: 'Eigenschaften',
} satisfies UiMessages['item'];

const fill = {
  label: 'Füllstand',
  percent: (percent) => `${percent} %`,
  left: (grams) => `${grams} g übrig`,
  leftPercent: (percent, grams) => `${percent} % (${grams} g) übrig`,
} satisfies UiMessages['fill'];

const stock = {
  levels: { low: 'Wenig', medium: 'Mittel', high: 'Viel' },
  gaugeLabel: (level) => `Bestand geschätzt: ${level}`,
  estimate: 'Bestand schätzen',
  estimateFor: (name) => `Bestand von ${name} schätzen`,
} satisfies UiMessages['stock'];

const quantity = {
  weigh: 'Wiegen',
  change: 'Menge ändern',
  enter: 'Menge eingeben',
  take: (n) => `${n} entnehmen`,
  add: (n) => `${n} hinzufügen`,
  current: (name, quantity) => `${name} · aktuell ${quantity}`,
  modeLabel: 'Art der Änderung',
  modeDelta: '± ändern',
  modeSet: 'Menge setzen',
  negative: 'Die Menge kann nicht negativ sein.',
  changePreview: (change) => `Änderung: ${change}`,
  newPreview: (quantity) => `Neu: ${quantity}`,
  newQuantity: 'Neue Menge',
  deltaLabel: 'Änderung (negativ = Entnahme)',
  deltaPlaceholder: 'z. B. -12 oder 25',
  invalidNumber: 'Bitte eine Zahl eingeben, z. B. 12 oder 1,5.',
  apply: 'Übernehmen',
  undo: 'Rückgängig',
  undone: (quantity) => `Rückgängig: ${quantity}`,
  alreadyZero: (name) => `${name}: Bestand ist schon 0.`,
  tareMissing: 'Für dieses Filament fehlt das Leergewicht der Spule.',
  levelToast: (name, level, low) => `${name}: ${level}${low ? ' – bald nachkaufen' : ''}`,
} satisfies UiMessages['quantity'];

const filter = {
  label: 'Filter',
  quick: { all: 'Alle', part: 'Bauteile', filament: 'Filamente', low: 'Bald leer' },
  category: 'Kategorie',
  removeCategory: (name) => `Kategorie ${name} entfernen`,
  byCategory: 'Nach Kategorie filtern',
  allCategories: 'Alle Kategorien',
  noCategories: 'Noch keine Kategorien.',
  sort: 'Sortieren',
  sortBy: 'Sortieren nach',
  sortCurrent: (label) => `Sortierung: ${label}`,
  sortOrder: 'Sortierung',
  sortOptions: { name: 'Name', updated: 'Zuletzt geändert', quantity: 'Bestand (knapp zuerst)' },
} satisfies UiMessages['filter'];

const locations = {
  itemCount: (n) => plural('de', n, 'Teil', 'Teile'),
  total: (count) => `${count} gesamt`,
  choose: 'Lagerort wählen',
  search: 'Ort suchen',
  listLabel: 'Lagerorte',
  noMatch: (query) => `Kein Ort passt zu „${query}“.`,
  createNamed: (name) => `„${name}“ als neuen Ort anlegen`,
  create: 'Neuen Ort anlegen',
  createTitle: 'Neuer Lagerort',
  editTitle: 'Lagerort bearbeiten',
  nameRequired: 'Bitte einen Namen eingeben.',
  name: 'Name',
  namePlaceholder: 'z. B. Kiste Elektronik',
  parent: 'Liegt in',
  parentHint: 'Leer lassen für einen eigenständigen Ort (z. B. Regal oder Raum).',
  noParent: '– kein übergeordneter Ort –',
  notes: 'Notiz',
  notesPlaceholder: 'z. B. Fächer A1–D6',
  createButton: 'Anlegen',
} satisfies UiMessages['locations'];

const combobox = {
  suggestions: (label) => `Vorschläge ${label}`,
  toggleList: (label, open) => `${label}: Liste ${open ? 'schließen' : 'öffnen'}`,
} satisfies UiMessages['combobox'];

const colors = {
  pick: 'Farbe auswählen',
  custom: 'Eigene Farbe wählen',
  quick: 'Schnellfarben',
  hue: 'Farbton',
  saturation: 'Sättigung',
  lightness: 'Helligkeit',
  degrees: (value) => `${value}°`,
  percent: (value) => `${value} %`,
  preview: (hex) => `Neue Farbe: ${hex}`,
  apply: 'Übernehmen',
  names: {
    black: 'Schwarz',
    white: 'Weiß',
    grey: 'Grau',
    natural: 'Natur',
    red: 'Rot',
    orange: 'Orange',
    yellow: 'Gelb',
    green: 'Grün',
    blue: 'Blau',
    purple: 'Lila',
    brown: 'Braun',
  },
} satisfies UiMessages['colors'];

const attributes = {
  namePlaceholder: 'Name, z. B. Länge (mm)',
  nameLabel: 'Attributname',
  valuePlaceholder: 'Wert',
  valueFor: (key) => `Wert für ${key || 'neues Attribut'}`,
  remove: (key) => `Attribut ${key} entfernen`,
  savedAs: 'Wird gespeichert als',
  add: 'Attribut hinzufügen',
} satisfies UiMessages['attributes'];

const photo = {
  title: 'Foto',
  camera: 'Kamera',
  gallery: 'Galerie',
  take: 'Foto aufnehmen',
  choose: 'Foto wählen',
  none: 'Noch kein Foto',
  remove: 'Foto entfernen',
  removed: 'Foto entfernt.',
  saved: (size) => `Foto gespeichert (${size}).`,
  shrinking: 'Verkleinere Foto …',
  uploading: (size) => `Lade hoch (${size}) …`,
} satisfies UiMessages['photo'];

const itemForm = {
  editTitle: 'Teil bearbeiten',
  duplicateTitle: 'Teil duplizieren',
  nameHintAuto: 'Entsteht aus Material, Zusatz und Farbe. Für eine Ausnahme einfach überschreiben.',
  nameHintCustom: 'Eigener Name, folgt nicht mehr Material, Zusatz und Farbe.',
  savedNext: (name) => `„${name}“ gespeichert. Weiter mit dem nächsten Teil.`,
  properties: (category) => `Eigenschaften · ${category}`,
  namePlaceholderFilament: 'Entsteht aus Material, Zusatz und Farbe',
  namePlaceholder: 'z. B. Zylinderkopfschraube M3×10',
  auto: (name) => `Automatisch: ${name}`,
  categoryNewHint:
    'Neue Kategorie – wird beim Speichern angelegt. Felder dafür legst du unter Inventar › Kategorien fest.',
  categoryPlaceholder: 'z. B. Schrauben',
  categorySuggestions: 'Kategorie-Vorschläge',
  location: 'Lagerort',
  preview: 'Vorschau',
  noPhoto: 'Kein Foto',
  uploadOnSave: (size) => `Wird beim Speichern hochgeladen (${size}).`,
  purchase: 'Kauf',
  spoolPriceHint: 'Was die ganze Spule gekostet hat.',
  nominalHint: 'Filament laut Packung, ohne Spule.',
  spoolSizes: 'Übliche Spulengrößen',
  perKg: 'pro kg',
  restValue: 'Rest der Spule ≈',
  weight: 'Gewicht',
  remainingHint: 'Oder Leer- und Bruttogewicht eintragen, dann wird es berechnet.',
  minStock: 'Mindestbestand',
  minStockFilamentHint: 'Darunter gilt die Spule als „bald leer“.',
  stockMode: 'Bestand erfassen',
  count: 'Zählen',
  estimate: 'Schätzen',
  estimatedStock: 'Geschätzter Bestand',
  estimateHint: 'Für Teile, die du nicht zählen willst. Bei „Wenig“ erscheint das Teil unter „Bald leer“.',
  quantity: 'Menge',
  stockValue: 'Bestand ≈',
  priceHint: 'Optional. Bei Packungen: Preis ÷ Anzahl, z. B. 12 € für 100 Stk = 0,12.',
  extras: 'Weitere Attribute',
  extrasHint: 'Alles, was die Vorlage nicht abdeckt, z. B. „Farbe“ oder „Länge (mm)“.',
  notesPlaceholder: 'z. B. Bezugsquelle, Verwendung',
  saveNext: 'Speichern & nächstes',
  spoolChooseBrand: 'Wähle oben den Hersteller, dann wird das Leergewicht der Spule vorgeschlagen.',
  spoolUnknown: (name) =>
    `Für „${name}“ ist kein Leergewicht hinterlegt. Am genauesten: eine leere Spule wiegen.`,
  spoolWhich: 'Welche Spule? ',
  spoolListHint: 'Leergewicht laut Liste, geschätzt. Am genauesten: eine leere Spule wiegen.',
  spoolListLabel: 'Leergewicht laut Spulenliste',
  rangeFrom: 'Von',
  rangeTo: 'Bis',
  rangeFromLabel: (label) => `${label}, von`,
  rangeToLabel: (label) => `${label}, bis (optional)`,
  errors: {
    range: 'Bitte einen Bereich wie 230–250 oder eine einzelne Zahl eingeben',
    number: 'Bitte eine Zahl eingeben',
    color: 'Farbwert wie #1A1A1A',
    attributeName: 'Bitte einen Namen angeben',
    attributeExists: (key) => `„${key}“ gibt es schon`,
    nameFromFilament: 'Material oder Farbe eintragen, daraus entsteht der Name',
  },
} satisfies UiMessages['itemForm'];

const categoryForm = {
  editTitle: 'Kategorie bearbeiten',
  notFound: (id) => `Kategorie #${id} nicht gefunden`,
  toList: 'Zu den Kategorien',
  maybeDeleted: 'Vielleicht wurde sie gelöscht.',
  saved: (name) => `Kategorie „${name}“ gespeichert.`,
  typePart: 'Bauteil',
  typeFilament: 'Filament',
  basics: 'Grunddaten',
  name: 'Name',
  fixedName: 'Standardkategorie – der Name ist fest.',
  renameOne: 'Umbenennen ändert auch die Kategorie des zugehörigen Teils.',
  renameMany: (n) => `Umbenennen ändert auch die Kategorie der ${n} zugehörigen Teile.`,
  namePlaceholder: 'z. B. Kabel',
  type: 'Art',
  typeLabel: 'Art:',
  typeFixed: '· nach dem Anlegen fest',
  filamentInfo:
    'Filament wird in g geführt und gewogen. Nenngewicht, Leergewicht und Bruttogewicht sind immer dabei und ' +
    'stehen deshalb nicht in der Liste unten.',
  defaultUnit: 'Standard-Einheit',
  defaultUnitHint: 'Für neue Teile dieser Kategorie.',
  units: 'Einheiten',
  estimate: 'Neue Teile schätzen statt zählen',
  estimateHint: 'Für Kleinteile, die du nicht zählst (Wenig / Mittel / Viel).',
  fields: (n) => `Felder · ${n}`,
  fieldsHint:
    'Erscheinen in dieser Reihenfolge beim Anlegen eines Teils. Entfernst du ein Feld, bleiben vorhandene ' +
    'Werte bei den Teilen als weitere Attribute erhalten.',
  addField: 'Feld hinzufügen',
  delete: 'Kategorie löschen',
  deleteTitle: (name) => `„${name}“ löschen?`,
  deleteItems: (n) =>
    `${n === 1 ? 'Das Teil darin kommt' : `Die ${n} Teile darin kommen`} nach „Sonstiges“ (Filament nach ` +
    '„Filament“). Ihre Werte bleiben als weitere Attribute erhalten.',
  unused: 'Kein Teil benutzt diese Kategorie.',
  deleted: (name) => `Kategorie „${name}“ gelöscht.`,
  placeholders: {
    text: 'optional',
    number: 'optional, z. B. 1,75',
    range: 'optional, z. B. 230–250',
    select: 'optional, z. B. einer der Werte',
    color: 'optional, z. B. #1A1A1A',
  },
  onCard: 'auf der Karte',
  newField: 'Neues Feld',
  check: 'Bitte prüfen',
  label: 'Bezeichnung',
  labelPlaceholder: 'z. B. Länge',
  kindHints: {
    select: 'Werte zum Antippen; freie Eingabe bleibt möglich.',
    color: 'Farbwähler mit Hex-Wert, z. B. für Filament.',
    number: 'Zahl, Komma oder Punkt; optional mit Einheit.',
    range: 'Zwei Zahlen, von und bis (oder nur eine), z. B. ein Temperaturbereich; optional mit Einheit.',
    text: 'Beliebiger Text; schon benutzte Werte werden vorgeschlagen.',
  },
  unit: 'Einheit',
  optional: 'optional',
  options: 'Auswahlwerte',
  optionsHint: 'Einer pro Zeile.',
  optionsPlaceholder: 'z. B.\nEdelstahl A2\nMessing',
  default: 'Vorbelegung',
  defaultHint: 'Wird bei neuen Teilen schon eingetragen.',
  showOnCard: 'Auf der Karte zeigen',
  cardFull: (n) => `Schon ${n} Felder auf der Karte.`,
  key: 'Schlüssel:',
  keyFixed: ' · bleibt fest, damit vorhandene Werte zugeordnet bleiben',
  moveUp: 'Feld nach oben',
  up: 'Nach oben',
  moveDown: 'Feld nach unten',
  down: 'Nach unten',
  removeField: 'Feld entfernen',
  remove: 'Entfernen',
  kinds: { text: 'Text', number: 'Zahl', range: 'Bereich', select: 'Auswahl', color: 'Farbe' },
  errors: {
    labelRequired: 'Bitte eine Bezeichnung angeben',
    labelLetter: 'Die Bezeichnung braucht mindestens einen Buchstaben',
  },
} satisfies UiMessages['categoryForm'];

const labels = {
  title: 'Etiketten drucken',
  summary: (labels, pages) =>
    `${plural('de', labels, 'Etikett', 'Etiketten')} · ${plural('de', pages, 'Seite', 'Seiten')}`,
  format: 'Format',
  formats: {
    a4: { name: 'A4-Bogen 70 × 37 mm', description: '24 Etiketten (3 × 8), z. B. Avery Zweckform 3474' },
    'a4-70x36': {
      name: 'A4-Bogen 70 × 36 mm',
      description: '24 Etiketten (3 × 8), z. B. Avery Zweckform 3475 oder 3490',
    },
    roll62: {
      name: 'Etikettendrucker 62 × 29 mm',
      description: 'Ein Etikett pro Seite, z. B. Brother DK-11209',
    },
    mini: { name: 'Mini 30 × 15 mm', description: 'Nur QR-Code und Nummer, ein Etikett pro Seite' },
  },
  edgeOffset: 'Druckerrand',
  edgeOffsetHint:
    'Die meisten Drucker lassen am Seitenrand einen Streifen frei (etwa 5 mm). Der Inhalt aller Etiketten wird so skaliert, dass er außerhalb bleibt – dann sehen alle gleich aus.',
  edgeOffsetInvalid: (max: number) => `Gib einen Abstand von 0 bis ${max} mm ein.`,
  keepCentered: 'Im Feld zentriert lassen',
  keepCenteredHint: 'Der Inhalt der Etiketten am Bogenrand wird zentriert, die Größe bleibt uniform.',
  contentScale: (percent: number) => `Inhalt auf ${percent} % skaliert`,
  firstFree: 'Erstes freies Feld',
  firstFreeHint: 'Für angebrochene Bögen: Tippe auf das Feld, mit dem es losgehen soll.',
  slot: (row, column) => `Zeile ${row}, Spalte ${column}`,
  selection: 'Auswahl',
  nothingSelected: 'Noch nichts ausgewählt.',
  remove: (title) => `${title} entfernen`,
  items: 'Teile',
  locations: 'Orte',
  localWarning: [
    'Die QR-Codes zeigen auf ',
    ' – das erreicht ein Handy nicht. Drucke von der veröffentlichten App aus oder setze ',
    '.',
  ],
  print: 'Drucken / Als PDF speichern',
  printHint:
    'Im Druckdialog: Ränder „Keine“, Skalierung 100 % (nicht „An Seite anpassen“). Im PDF-Programm: „Tatsächliche Größe“.',
  morePages: (n) => `… und ${plural('de', n, 'weitere Seite', 'weitere Seiten')}.`,
  locationNumber: (id) => `Ort #${id}`,
  specs: { nozzle: 'Düse', bed: 'Bett', spool: 'Spule' },
  pickItems: 'Teile auswählen',
  pickLocations: 'Orte auswählen',
  done: (n) => `Fertig (${n})`,
  searchPlaceholder: 'Suchen, z. B. „m3“',
  searchLabel: 'Teile suchen',
  deselectMatches: 'Treffer abwählen',
  selectMatches: (n) => `Alle ${n} Treffer auswählen`,
} satisfies UiMessages['labels'];

const scan = {
  title: 'Scannen',
  subtitle: 'Ein Teil über sein Etikett finden',
  httpsOnly: 'Die Kamera funktioniert nur über HTTPS (oder localhost). Gib die Nummer unten von Hand ein.',
  denied: 'Kein Zugriff auf die Kamera. Erlaube ihn in den Website-Einstellungen des Browsers.',
  noCamera: 'Keine Kamera gefunden. Gib die Nummer unten von Hand ein.',
  detectorFailed: 'Der QR-Erkenner konnte nicht geladen werden.',
  starting: 'Starte Kamera …',
  torchOn: 'Taschenlampe an',
  torchOff: 'Taschenlampe aus',
  hint: 'Halte den QR-Code eines Etiketts in den Rahmen.',
  foreign: 'Kein Etikett dieser App',
  continue: 'Weiter scannen',
  numberRequired: 'Bitte eine Nummer wie 12 eingeben.',
  enterNumber: 'Nummer eingeben',
  kind: 'Art',
  item: 'Teil',
  location: 'Ort',
  numberPlaceholder: 'z. B. 12',
  open: 'Öffnen',
} satisfies UiMessages['scan'];

const categories = {
  other: 'Sonstiges',
  title: 'Kategorien',
  count: (n) => plural('de', n, 'Kategorie', 'Kategorien'),
  new: 'Neue Kategorie',
  intro:
    'Eine Kategorie legt fest, welche Felder beim Anlegen eines Teils erscheinen und welche Werte auf der Karte stehen.',
  loading: 'Lade Kategorien …',
  emptyTitle: 'Noch keine Kategorien',
  emptyText: 'Lege die erste Kategorie an, z. B. „Schrauben“ mit Gewinde und Länge.',
  parts: 'Bauteile',
  filament: 'Filament',
  fields: (n) => plural('de', n, 'Feld', 'Felder'),
  notCreated: 'noch nicht angelegt',
  estimated: 'geschätzt',
  unit: (unit) => `Einheit ${unit}`,
  builtin: 'Standard',
} satisfies UiMessages['categories'];

const inventory = {
  loading: 'Lade Inventar …',
  searchPlaceholder: 'Suchen, z. B. „m3 messing“',
  searchLabel: 'Inventar durchsuchen',
  filtered: (shown, total) => `${shown} von ${total}`,
  emptyTitle: 'Noch keine Teile',
  emptyAction: 'Erstes Teil anlegen',
  emptyText: 'Lege Schrauben, Filamente und alles andere an, um den Überblick zu behalten.',
  emptyTextReadOnly: 'Hier gibt es für dich noch nichts zu sehen.',
  noMatchTitle: 'Nichts gefunden',
  resetFilters: 'Filter zurücksetzen',
  noMatchQuery: (query) => `Kein Teil passt zu „${query}“.`,
  noMatchFilters: 'Kein Teil passt zu den gewählten Filtern.',
} satisfies UiMessages['inventory'];

const locationsPage = {
  title: 'Lagerorte',
  tab: 'Orte',
  count: (n) => plural('de', n, 'Ort', 'Orte'),
  new: 'Neuer Ort',
  loading: 'Lade Orte …',
  emptyTitle: 'Noch keine Lagerorte',
  emptyAction: 'Ersten Ort anlegen',
  emptyText: 'Lege Regale, Kisten und Fächer an – Orte lassen sich beliebig verschachteln.',
  withoutLocation: (n) => (n === 1 ? '1 Teil hat keinen Lagerort.' : `${n} Teile haben keinen Lagerort.`),
} satisfies UiMessages['locationsPage'];

const locationDetail = {
  title: 'Lagerort',
  notFound: (id) => `Ort #${id} nicht gefunden`,
  all: 'Alle Orte',
  edit: 'Ort bearbeiten',
  path: 'Pfad',
  addItem: 'Teil hier anlegen',
  child: 'Unterort',
  children: 'Unterorte',
  items: (count) => `Teile · ${count}`,
  recursive: 'inkl. Unterorte',
  noItems: 'Hier liegen keine Teile.',
  noDirectItems: 'Direkt hier liegen keine Teile.',
  deleteTitle: 'Ort löschen?',
  deleteMessage: (name) => `„${name}“ wird gelöscht.`,
  notEmptyTitle: 'Ort ist nicht leer',
  understood: 'Verstanden',
} satisfies UiMessages['locationDetail'];

const itemDetail = {
  close: 'Detail schließen',
  notFound: (id) => `Teil #${id} nicht gefunden`,
  toList: 'Zur Liste',
  maybeDeleted: 'Vielleicht wurde es gelöscht.',
  photoChange: 'Foto ansehen oder ändern',
  photoAdd: 'Foto hinzufügen',
  stock: 'Bestand',
  stockEstimated: 'Bestand (geschätzt)',
  min: (quantity) => `Mindestens ${quantity}`,
  costs: 'Kosten',
  notes: 'Notizen',
  duplicate: 'Duplizieren',
  meta: (id, category, created, updated) =>
    `#${id} · ${category} · angelegt ${created} · geändert ${updated}`,
  deleteTitle: 'Teil löschen?',
  deleteMessage: (name, id) =>
    `„${name}“ wird endgültig gelöscht. Die Nummer #${id} wird nicht neu vergeben, gedruckte Etiketten zeigen dann ins Leere.`,
  spoolPrice: 'Preis der Spule',
  priceFor: (price, grams) => `${price} für ${grams} g`,
  perKg: 'Preis je kg',
  remainingValue: 'Wert des Rests',
  perUnit: (unit) => `Preis pro ${unit}`,
  stockValue: 'Wert des Bestands',
} satisfies UiMessages['itemDetail'];

const weigh = {
  title: 'Spule wiegen',
  noTare:
    'Für diese Spule ist kein Leergewicht hinterlegt. Ohne Leergewicht lässt sich aus dem Bruttogewicht kein ' +
    'Restgewicht berechnen.',
  addTare: 'Leergewicht eintragen',
  intro: 'Lege die Spule samt Filament auf die Waage und trage das Gewicht ein.',
  grossLabel: 'Bruttogewicht (Spule + Filament)',
  grossPlaceholder: 'z. B. 812',
  invalidWeight: 'Bitte ein Gewicht in Gramm eingeben.',
  tare: 'Leergewicht Spule',
  net: 'Restgewicht',
  noNominal: 'Ohne Nenngewicht kein Füllstand in Prozent.',
} satisfies UiMessages['weigh'];

const inventoryNav = {
  label: 'Bereiche des Inventars',
  items: 'Teile',
  locations: 'Orte',
  scan: 'Scannen',
  categories: 'Kategorien',
  labels: 'Etiketten',
} satisfies UiMessages['inventoryNav'];

const transfer = {
  title: 'Import & Wiederherstellung',
  loading: 'Lade Stand …',
  counts: 'In dieser App',
  locations: 'Lagerorte',
  categories: 'Kategorien',
  items: 'Teile',
  import: 'Aus einer Datei importieren',
  importIntro:
    'Nimmt den JSON-Export der früheren Inventar-App oder einen Export bzw. ein Backup dieser App. Nummern und Zeitangaben bleiben, wie sie in der Datei stehen, gedruckte QR-Etiketten gelten also weiter. Fotos stehen nicht in der Datei; sie bleiben, wo sie sind.',
  chooseFile: 'Datei wählen',
  chooseOther: 'Andere Datei wählen',
  reading: 'Lese Datei …',
  fileErrors: {
    not_json: 'Diese Datei ist kein gültiges JSON.',
    not_export:
      'Diese Datei ist kein Inventar-Export: Sie braucht die Listen „locations“, „categories“ und „items“.',
    unreadable: 'Die Datei konnte nicht gelesen werden.',
  },
  preview: 'Was passieren wird',
  file: 'Datei',
  origins: {
    'inventory-app': 'Export der früheren Inventar-App',
    'this-app': 'Export oder Backup dieser App',
  },
  exportedAt: (date) => `vom ${date}`,
  inFile: 'In der Datei',
  willReplace: (locations, categories, items) =>
    `Alles im Inventar dieser App wird ersetzt, nicht zusammengeführt: ${locations}, ${categories} und ${items} fallen weg.`,
  willFill: 'Das Inventar dieser App ist leer; die Zeilen der Datei werden übernommen.',
  locationCount: (n) => plural('de', n, 'Lagerort', 'Lagerorte'),
  categoryCount: (n) => plural('de', n, 'Kategorie', 'Kategorien'),
  itemCount: (n) => plural('de', n, 'Teil', 'Teile'),
  start: 'Importieren',
  importing: 'Importiere …',
  replaceTitle: 'Inventar ersetzen?',
  replaceText: (locations, categories, items) =>
    `${locations}, ${categories} und ${items} dieser App werden gelöscht und durch die Datei ersetzt. Das lässt sich nicht rückgängig machen – lade vorher den aktuellen Stand herunter, wenn du unsicher bist.`,
  replaceConfirm: 'Ersetzen',
  failed: 'Der Import hat nicht geklappt',
  nothingChanged: 'Es wurde nichts geändert.',
  done: 'Import abgeschlossen',
  imported: (locations, categories, items) => `Importiert: ${locations}, ${categories}, ${items}.`,
  replaced: (locations, categories, items) => `Ersetzt: ${locations}, ${categories}, ${items}.`,
  addedCategories: (names) => `Kategorien ergänzt, weil Teile sie nennen: ${names}.`,
  nextIds: (items, locations) =>
    `Neue Teile bekommen eine Nummer über ${items}, neue Orte über ${locations} – keine Nummer aus der Datei wird neu vergeben.`,
  toInventory: 'Inventar öffnen',
  offline: 'Offline – der Import braucht eine Verbindung.',
} satisfies UiMessages['transfer'];

// --- End of the sections ---

export const de = {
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
} satisfies UiMessages;
