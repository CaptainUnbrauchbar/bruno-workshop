// API texts, German (shape of en.ts; a missing or extra key is a type error).

import { formatBytes } from '../../format';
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
import type { ApiMessages } from './en';

const plural = (n: number, one: string, other: string) => `${n} ${n === 1 ? one : other}`;

export const de = {
  status: {
    queued: 'Wartet',
    printing: 'Druckt',
    done: 'Abholbereit',
    picked_up: 'Abgeholt',
    rejected: 'Abgelehnt',
  },
  printer: { '3d': '3D-Druck', paper: 'Papierdruck' },
  colorMode: { bw: 'Schwarzweiß', color: 'Farbe' },
  fileKind: { model: '3D-Modell', image: 'Foto', document: 'PDF' },

  validation: {
    name_empty: 'Name darf nicht leer sein',
    name_too_long: `Name ist zu lang (max. ${USER_NAME_MAX} Zeichen)`,
    pin_too_short: `PIN braucht mindestens ${PIN_MIN} Zeichen`,
    pin_too_long: `PIN ist zu lang (max. ${PIN_MAX} Zeichen)`,
    pin_whitespace: 'PIN darf keine Leerzeichen enthalten',
    admin_pin_too_short: `Admins brauchen eine PIN oder ein Passwort mit mindestens ${ADMIN_PIN_MIN} Zeichen`,
    login_name_required: 'Bitte Namen eingeben',
    login_pin_required: 'Bitte PIN eingeben',
    current_pin_required: 'Bitte aktuelle PIN eingeben',
    link_protocol: 'Nur Links mit http:// oder https://',
    link_too_long: 'Link ist zu lang',
    date_format: 'Datum im Format JJJJ-MM-TT',
    date_invalid: 'Ungültiges Datum',
    color_hex_format: 'Farbwert im Format #RRGGBB',
    title_empty: 'Titel darf nicht leer sein',
    title_too_long: 'Titel ist zu lang (max. 120 Zeichen)',
    description_empty: 'Bitte beschreiben, was gedruckt werden soll',
    description_too_long: 'Beschreibung ist zu lang (max. 5000 Zeichen)',
    links_too_many: `Höchstens ${MAX_LINKS} Links`,
    quantity_integer: 'Anzahl muss eine ganze Zahl sein',
    quantity_too_small: 'Mindestens 1',
    quantity_too_large: `Höchstens ${MAX_QUANTITY}`,
    comment_empty: 'Nachricht darf nicht leer sein',
    comment_too_long: `Nachricht ist zu lang (max. ${MAX_COMMENT_LENGTH} Zeichen)`,
    grams_negative: 'Darf nicht negativ sein',
    grams_too_large: 'Mehr als 10 kg? Bitte prüfen.',
    token_name_empty: 'Bitte einen Namen eingeben',
    token_name_too_long: 'Name ist zu lang (max. 60 Zeichen)',
    language_invalid: 'Unbekannte Sprache',
    push_preferences_empty: 'Nenn mindestens einen Schalter, der sich ändern soll',
  },

  errors: {
    invalidInput: (summary: string) => `Ungültige Eingabe – ${summary}`,
    moreIssues: (count: number) => (count === 1 ? 'und 1 weiterer Fehler' : `und ${count} weitere Fehler`),
    unknownPath: (method: string, path: string) => `Unbekannter API-Pfad: ${method} ${path}`,
    invalidJson: 'Der Request-Body ist kein gültiges JSON.',
    unsupportedContentType: 'Nicht unterstützter Content-Type. Erwartet wird application/json.',
    csrf: 'Anfrage von fremder Herkunft abgelehnt (CSRF-Schutz).',
    requestFailed: 'Fehler bei der Anfrage.',
    internal: 'Interner Fehler. Details stehen im Worker-Log.',

    loginRequired: 'Bitte anmelden.',
    invalidToken: 'Ungültiges oder widerrufenes API-Token.',
    sessionOnly: 'Das geht nur angemeldet in der App, nicht mit einem API-Token.',
    adminOnly: 'Dieser Bereich ist nur für Admins.',
    tokensNotAllowed: 'Dein Konto darf keine API-Tokens verwenden. Ein Admin kann das unter Nutzer erlauben.',
    inventoryNotAllowed:
      'Dein Konto darf das Inventar nicht sehen. Ein Admin kann das unter Nutzer erlauben.',
    accountDisabled: 'Dein Zugang ist deaktiviert. Wende dich an den Admin.',
    wrongNameOrPin: 'Name oder PIN falsch.',
    currentPinWrong: 'Die aktuelle PIN stimmt nicht.',
    samePin: 'Die neue PIN ist dieselbe wie die aktuelle.',
    adminPinRequired: `Admins brauchen eine PIN oder ein Passwort mit mindestens ${ADMIN_PIN_MIN} Zeichen. Vergib zusammen mit der Admin-Rolle eine neue.`,
    attemptsLeft: (n: number) => `Noch ${plural(n, 'Versuch', 'Versuche')}.`,
    tooManyAttempts: (wait: string) => `Zu viele Fehlversuche. Versuche es in ${wait} wieder.`,
    wait: (seconds: number) => {
      const minutes = Math.ceil(seconds / 60);
      return minutes >= 90
        ? plural(Math.round(minutes / 60), 'Stunde', 'Stunden')
        : plural(minutes, 'Minute', 'Minuten');
    },

    jobNotFound: (id: number) => `Auftrag #${id} wurde nicht gefunden.`,
    jobNotEditable:
      'Der Auftrag wartet nicht mehr und lässt sich deshalb nicht mehr ändern. Schreib dem Admin, wenn sich etwas ändern soll.',
    requestNotAllowed: (printer: string) =>
      `Dein Konto darf diese Art von Druck nicht anfragen (${printer}). Ein Admin kann das unter Nutzer erlauben.`,
    jobPrinting: 'Der Auftrag wird gerade gedruckt und lässt sich nicht mehr zurückziehen.',
    jobArchived:
      'Der Auftrag ist schon bearbeitet und bleibt im Archiv. Nur wartende Aufträge lassen sich zurückziehen.',
    tooManyQueued: `Du hast schon ${MAX_QUEUED_PER_USER} wartende Aufträge. Warte, bis einige gedruckt sind, oder ziehe welche zurück.`,
    moveQueuedOnly: 'Nur wartende Aufträge lassen sich verschieben.',
    filamentOnly3d: 'Filamentverbrauch gibt es nur bei 3D-Aufträgen.',
    eventNotFound: (id: number) => `Eintrag #${id} wurde nicht gefunden.`,
    commentNotFound: (id: number) => `Nachricht #${id} wurde nicht gefunden.`,
    ownCommentsOnly: 'Nur eigene Nachrichten lassen sich löschen.',

    fileNotFound: 'Datei wurde nicht gefunden.',
    fileNotInJob: (fileId: number, jobId: number) => `Datei #${fileId} gehört nicht zu Auftrag #${jobId}.`,
    fileDeleted:
      'Die Datei wurde gelöscht (Aufbewahrungsfrist abgelaufen oder von Hand). Der Auftrag bleibt im Archiv.',
    tooManyFiles: `Höchstens ${MAX_FILES_PER_JOB} Dateien je Auftrag.`,
    fileTypeNotAllowed: (kind: string, extensions: string) => `Erlaubt für ${kind}: ${extensions}.`,
    contentLengthMissing: 'Content-Length fehlt – die Dateigröße muss vorab bekannt sein.',
    fileTooLarge: (maxBytes: number) => `Die Datei ist größer als ${formatBytes(maxBytes, 'de')}.`,
    fileEmpty: 'Die Datei ist leer.',
    bodyEmpty: 'Der Body ist leer – erwartet wird die Datei.',
    fileInvalid: (type: string) => `Die Datei ist kein gültiges ${type}.`,
    openJobFiles: 'Dateien offener Aufträge werden noch gebraucht. Erst fertigmelden oder ablehnen.',
    backupNotFound: (name: string) => `Backup „${name}“ wurde nicht gefunden.`,

    userNotFound: (id: number) => `Nutzer #${id} wurde nicht gefunden.`,
    nameTaken: (name: string) => `Den Namen „${name}“ gibt es schon.`,
    cannotRemoveOwnAdmin: 'Du kannst dir die Admin-Rechte nicht selbst entziehen.',
    needOneAdmin: 'Es muss mindestens einen aktiven Admin geben.',
    cannotDeactivateSelf: 'Du kannst dich nicht selbst deaktivieren.',
    cannotDeleteSelf: 'Du kannst dich nicht selbst löschen.',
    tooManyTokens: (max: number) => `Höchstens ${max} Tokens. Lösch erst ein altes.`,
    tokenNotFound: (id: number) => `Token #${id} wurde nicht gefunden.`,
    bridgeTokenAdminOnly: 'Nur Admins können ein Token für die Drucker-Bridge anlegen.',
    bridgeTokenScope:
      'Das ist ein Token der Drucker-Bridge. Es erreicht /api/bridge/ und vom Inventar nur die Filamentspulen: ' +
      'lesen, eine anlegen, die Tag-Felder einer Spule schreiben.',
    bridgeSpoolCategory: (name: string) =>
      `„${name}“ ist keine Filament-Kategorie des Inventars. Die Drucker-Bridge legt Spulen nur in einer ` +
      'vorhandenen Filament-Kategorie an.',
    bridgeOnly:
      'Dieser Pfad ist für die Drucker-Bridge. Ruf ihn mit einem Bridge-Token oder dem API-Token eines Admins auf.',
    bridgeIdMissing:
      'Jedes Ereignis und jede Buchung braucht eine ID (eine UUID): `id` oder, bei nur einem Eintrag, den Header Idempotency-Key.',
    bridgeBodyTooLarge: (maxBytes: number) =>
      `Der Body ist größer als ${formatBytes(maxBytes, 'de')}. Schick weniger Ereignisse oder Buchungen pro Aufruf.`,
    pushEventAdminOnly: (events: string) => `Diese Benachrichtigungen gibt es nur für Admins: ${events}.`,

    // Kamera für Zuschauer (Cloudflare Realtime)
    cameraUnavailable: 'Die Kamera ist für das Zuschauen über die App nicht eingerichtet.',
    cameraFailed: 'Der Kameradienst hat nicht geantwortet. Versuch es gleich noch einmal.',
    cameraNotAllowed: 'Du darfst die Kamera hier nicht sehen.',
    cameraViewerNotFound: 'Diese Kameraverbindung ist beendet. Verbinde dich neu.',
    cameraTooManyViewers: 'Zu viele Kameraverbindungen sind offen. Schließ zuerst eine.',

    // Slicen für Nutzer
    slicingNotAllowed: 'Du darfst diesen Auftrag nicht slicen.',
    slicingOffline:
      'Der Rechner am Drucker ist gerade nicht verbunden, deshalb kann nichts gesliced werden. Versuch es später noch einmal.',
    slicingNotAvailable:
      'Gerade kann nichts gesliced werden. Versuch es später noch einmal oder frag den Admin.',
    slicingNotWaiting: 'Nur ein Auftrag, der noch wartet, kann gesliced werden.',
    slicingNotAModel:
      'Nur eine STL-Datei oder ein ungeslicetes 3MF-Projekt des Auftrags kann gesliced werden.',
    slicingNoProjects:
      'Der Rechner am Drucker kann noch keine 3MF-Projekte slicen. Mit einer STL-Datei geht es.',
    slicingNotAProject: 'Eine STL-Datei hat keine Platten und keine Farben. Wähl ein Filament für sie.',
    slicingModelTooLarge: 'Diese Datei ist zu groß, um hier gesliced zu werden.',
    slicingTooManyFilaments: (limit: number) =>
      `Ein Druck kann höchstens ${limit} verschiedene Filamente haben. Gib mehreren Farben dasselbe.`,
    slicingTooManyCopies: (limit: number) =>
      limit === 1
        ? 'Der Rechner am Drucker kann noch nicht mehrere Stück auf einmal drucken.'
        : `Höchstens ${limit} Stück lassen sich auf einmal slicen.`,
    slicingTooManyModels: (limit: number) =>
      limit === 1
        ? 'Der Rechner am Drucker kann noch nicht mehrere Modelle auf eine Platte legen.'
        : `Höchstens ${limit} verschiedene Modelle lassen sich auf einmal slicen.`,
    slicingOthersNotStl: 'Nur STL-Dateien dieser Anfrage können sich eine Platte teilen.',
    slicingModelsTooLarge:
      'Diese Modelle sind zusammen zu groß, um hier gesliced zu werden. Slice sie einzeln.',
    slicingProfileUnknown: 'Dieses Profil kann nicht gewählt werden. Wähl das Profil noch einmal.',
    slicingSpoolUnknown: 'Diese Spule ist nicht im Inventar, oder auf ihr ist kein Filament mehr.',
    slicingBusy: 'Du slicest gerade schon etwas. Warte, bis es fertig ist.',
    slicingDailyLimit: (limit: number) =>
      `Du hast heute schon ${limit}-mal gesliced. Versuch es morgen wieder.`,
    slicingNotFound: 'Dieser Slicing-Vorgang wurde nicht gefunden.',
    slicingNotYours: 'Nur wer das Slicen gestartet hat oder ein Admin kann es abbrechen oder verwerfen.',
    slicingNotCancellable: 'Dieser Slicing-Vorgang ist schon beendet.',
    slicingNoPreview: 'Dieser Slicing-Vorgang hat keine Vorschau.',
    slicingPreviewTooLarge: 'Die Vorschau ist zu groß.',
    slicingTimeout: 'Der Rechner am Drucker hat sich nicht rechtzeitig gemeldet. Slice noch einmal.',
    slicingLost:
      'Der Rechner am Drucker hat diesen Vorgang verloren (er wurde neu gestartet). Slice noch einmal.',

    photoNotFound: 'Foto wurde nicht gefunden.',
    inventoryUnavailable: 'Inventar nicht verfügbar.',
  },

  inventory: {
    imageTypeExpected: 'Erwartet wird ein Bild als image/webp oder image/jpeg.',
    imageTooLarge: `Das Bild ist größer als ${Math.round(IMAGE_MAX_BYTES / 1024)} KB.`,
    imageBodyEmpty: 'Der Body ist leer – erwartet wird das Bild.',
    imageInvalid: (type) => `Die Datei ist kein gültiges ${type}-Bild.`,
    imageNotFound: 'Bild wurde nicht gefunden.',

    categoryNotFound: (id) => `Kategorie #${id} wurde nicht gefunden.`,
    categoryExists: (name) => `Die Kategorie „${name}“ gibt es schon.`,
    categoryBuiltinRename: (name) => `„${name}“ ist eine Standardkategorie und kann nicht umbenannt werden.`,
    categoryBuiltinDelete: (name) => `„${name}“ ist eine Standardkategorie und kann nicht gelöscht werden.`,
    slicerPresetFilamentOnly: 'Nur Filament-Kategorien haben ein OrcaSlicer-Filamentprofil.',
    categoryIssue: (issue) => {
      switch (issue.code) {
        case 'duplicate_field':
          return `Das Feld „${issue.key}“ gibt es schon`;
        case 'builtin_weight_field':
          return `„${issue.key}“ ist bei Filament fest eingebaut`;
        case 'builtin_spool_field':
          return `„${issue.key}“ ist ein fest eingebautes Spulenfeld von Filament`;
        case 'default_not_number':
          return 'Vorbelegung muss eine Zahl sein';
        case 'default_not_range':
          return 'Vorbelegung muss ein Bereich wie 230–250 sein';
        case 'default_not_color':
          return 'Vorbelegung als Farbwert wie #1A1A1A';
        case 'default_not_text':
          return 'Vorbelegung muss Text sein';
        case 'summary_not_field':
          return `„${issue.key}“ ist kein Feld dieser Kategorie`;
        case 'summary_duplicate':
          return `„${issue.key}“ steht doppelt in der Liste`;
      }
    },

    itemNotFound: (id) => `Teil #${id} wurde nicht gefunden.`,
    itemChangedMeanwhile:
      'Das Teil wurde im selben Moment geändert (gewogen, gebucht oder anderswo gespeichert). Lade es neu und wiederhole es.',
    locationMissing: (id) => `Lagerort #${id} existiert nicht.`,
    unknownLocation: 'Unbekannter Lagerort',
    rangeInvalid: (label) =>
      `„${label}“ muss ein Bereich wie 230–250 (oder eine einzelne Zahl) von 0 bis ${RANGE_MAX_VALUE} sein.`,
    rangeInvalidShort: 'Erwartet wird ein Bereich wie 230–250 oder eine einzelne Zahl',
    nameMissingFilament: 'Name fehlt: `name` oder `material`/`farbe_name` angeben',
    estimatedStock: (name) =>
      `„${name}“ hat einen geschätzten Bestand (Wenig/Mittel/Viel) statt einer Anzahl. Füllstand per PATCH ` +
      '{ "stock_level": "low" | "medium" | "high" } setzen oder mit { "stock_level": null, "quantity": … } aufs ' +
      'Zählen umstellen.',
    weighOnlyFilament: 'Nur Filamente können gewogen werden. Für Bauteile die Menge anpassen.',
    tareMissing:
      'Für dieses Filament ist kein Leergewicht der Spule (leergewicht_g) hinterlegt. Bitte zuerst eintragen.',
    tareMissingShort: 'Leergewicht fehlt',

    spoolFieldInvalid: (key) => {
      switch (key) {
        case 'nfc_uid':
          return 'Die NFC-Tag-UID muss 4, 7 oder 10 Bytes in Hex sein (8, 14 oder 20 Hex-Ziffern), z. B. 04A1B2C3D4E5F6';
        case 'bambu_tray_uuid':
          return 'Die Bambu-Spulen-ID muss aus 32 Hex-Ziffern bestehen und darf nicht nur aus Nullen bestehen';
        default:
          return 'Die Bambu-Filament-ID muss aus 2 bis 16 Buchstaben oder Ziffern bestehen, z. B. GFL99';
      }
    },
    spoolFieldFilamentOnly: (key) => `„${key}“ gibt es nur bei Filamentspulen`,
    spoolIdTaken: (key, value, name, id) =>
      `${key === 'nfc_uid' ? `Der NFC-Tag ${value}` : `Die Bambu-Spulen-ID ${value}`} gehört schon zu ` +
      `„${name}“ (#${id}).`,
    spoolIdTakenShort: (name, id) => `Gehört schon zu „${name}“ (#${id})`,
    spoolChanged: (key) =>
      `„${key}“ dieser Spule ist nicht mehr, was du gelesen hast: Jemand hat es zwischenzeitlich geändert. Es wurde nichts geschrieben.`,
    spoolChangedShort: 'Zwischenzeitlich geändert',
    spoolIdTwiceInFile: (key, value, first, second) =>
      `${key === 'nfc_uid' ? `Der NFC-Tag ${value}` : `Die Bambu-Spulen-ID ${value}`} gehört in der Datei zu ` +
      `Teil #${first} und zu Teil #${second}; erlaubt ist nur ein Teil.`,
    lookupNeedsOne: 'Gib genau einen der Parameter nfc_uid und bambu_tray_uuid an.',
    spoolNotFound: (key, value) =>
      `${key === 'nfc_uid' ? `Kein Teil hat den NFC-Tag ${value}` : `Kein Teil hat die Bambu-Spulen-ID ${value}`}.`,

    notASpool: (id) => `Teil #${id} ist keine Filamentspule.`,
    bookingNotFound: 'Diese Buchung gibt es nicht.',
    bookingNoQuestion: 'Zu dieser Buchung ist keine Frage (mehr) offen.',
    bookingHasSpool:
      'Diese Buchung hat ihre Spule schon: Sie wurde abgezogen und wird nicht noch einmal abgezogen.',

    locationNotFound: (id) => `Lagerort #${id} wurde nicht gefunden.`,
    parentMissing: (id) => `Übergeordneter Ort #${id} existiert nicht.`,
    locationCycle: 'Ein Ort kann nicht in sich selbst oder in einen seiner Unterorte verschoben werden.',
    locationNotEmpty: (name, children, items) => {
      const parts: string[] = [];
      if (children > 0) parts.push(children === 1 ? '1 Unterort' : `${children} Unterorte`);
      if (items > 0) parts.push(items === 1 ? '1 Teil' : `${items} Teile`);
      return `„${name}“ enthält noch ${parts.join(' und ')}. Verschiebe oder lösche sie zuerst.`;
    },
    locationNotEmptyShort: (name) => `„${name}“ ist nicht leer und kann nicht gelöscht werden.`,

    importNotEmpty: (locations, categories, items) =>
      `Das Inventar enthält schon Daten (${plural(locations, 'Lagerort', 'Lagerorte')}, ` +
      `${plural(categories, 'Kategorie', 'Kategorien')}, ${plural(items, 'Teil', 'Teile')}). Ein Import ersetzt ` +
      'alles. Zum Bestätigen mit replace=true wiederholen.',
    importDuplicateId: (id) => `ID ${id} kommt mehrfach vor`,
    importDuplicateCategory: (name) =>
      `Die Kategorie „${name}“ kommt mehrfach vor (Groß-/Kleinschreibung zählt nicht)`,
    importParentMissing: (id) => `Übergeordneter Ort #${id} fehlt in der Datei`,
    importLocationCycle: 'Die Lagerorte bilden einen Kreis',
    importLocationMissing: (id) => `Lagerort #${id} fehlt in der Datei`,

    validation: {
      attribute_value: 'Attributwerte müssen Text, Zahl oder true/false sein',
      attribute_key: 'Ungültiger Attribut-Schlüssel: nur a–z, 0–9 und _, Beginn mit Buchstabe',
      too_many_attributes: `Höchstens ${MAX_ATTRIBUTES} Attribute pro Teil`,
      name_empty: 'Name darf nicht leer sein',
      name_too_long: `Name ist zu lang (max. ${NAME_MAX_LENGTH} Zeichen)`,
      not_negative: 'Darf nicht negativ sein',
      price_too_high: 'Preis ist zu hoch',
      category_empty: 'Kategorie darf nicht leer sein',
      weight_not_negative: 'Gewicht darf nicht negativ sein',
      field_key_pattern: 'Schlüssel: nur a–z, 0–9 und _, Beginn mit Buchstabe',
      label_empty: 'Bezeichnung darf nicht leer sein',
      category_name_too_long: `Name ist zu lang (max. ${CATEGORY_NAME_MAX_LENGTH} Zeichen)`,
      too_many_fields: `Höchstens ${MAX_CATEGORY_FIELDS} Felder pro Kategorie`,
      too_many_summary: `Höchstens ${MAX_SUMMARY_KEYS} Felder auf der Karte`,
      slicer_preset_too_long: `Der Profilname ist zu lang (max. ${SLICER_PRESET_MAX_LENGTH} Zeichen)`,
      slicer_preset_line: 'Der Profilname muss eine Zeile Text sein',
      slicer_preset_filament_only: 'Nur Filament-Kategorien haben ein OrcaSlicer-Filamentprofil',
      import_shape:
        'Erwartet wird ein Inventar-Export mit `locations`, `categories` und `items` (oben oder unter `inventory`)',
      filament_unit: 'Filament hat immer die Einheit g',
      filament_not_estimated: 'Nur Bauteile können einen geschätzten Bestand haben, Filament wird gewogen',
      filament_category: 'Filament-Kategorien haben die Einheit g und werden nie geschätzt',
      image_key_invalid: 'Kein Foto des Inventars (erwartet wird items/{id}/{uuid}.webp oder .jpg)',
      timestamp_invalid: 'Keine gültige Zeitangabe (erwartet wird ISO 8601, z. B. 2026-12-11T14:03:00Z)',
    },
  },

  bridge: {
    history: {
      job_failed: 'Der Druck ist fehlgeschlagen.',
      job_cancelled: 'Der Druck wurde abgebrochen.',
      outcome_bad: 'Der Druck ist nicht gelungen.',
      job_removed: 'Der Druck wurde aus der Druckerwarteschlange genommen.',
      plate_missing: 'Noch nicht fertig: Ein fehlgeschlagener Teil muss noch einmal gedruckt werden.',
      not_started: 'Ein Druck ist nicht gestartet, und am Drucker ist nichts weiter eingeplant.',
      start_after_end: 'Der Start eines Drucks kam erst nach seinem Ende an: Es hat sich nichts geändert.',
    },
    late: (minutes) => {
      const hours = Math.round(minutes / 60);
      const duration =
        hours < 48 ? plural(hours, 'Stunde', 'Stunden') : plural(Math.round(hours / 24), 'Tag', 'Tage');
      return `Der Drucker hat das erst ${duration} später gemeldet, darum kam keine Benachrichtigung.`;
    },
  },

  push: {
    newJob: (printer: string, viaApi: boolean) => `Neuer Auftrag (${printer}${viaApi ? ', per API' : ''})`,
    statusText: {
      queued: 'Wartet wieder in der Warteschlange.',
      printing: 'Wird jetzt gedruckt.',
      done: 'Ist fertig und kann abgeholt werden.',
      picked_up: 'Als abgeholt markiert.',
      rejected: 'Wurde abgelehnt.',
    },
    comment: (name: string, title: string) => `${name} zu „${title}“`,
    testTitle: 'Benachrichtigungen funktionieren',
    testBody: 'So erfährst du, wenn sich bei deinen Druckaufträgen etwas tut.',
    machine: {
      finishedTitle: 'Druck fertig – Platte freiräumen',
      finishedNothing: 'Vor dem nächsten Druck muss die Platte frei sein.',
      failedTitle: {
        filament_runout: 'Druck fehlgeschlagen: Das Filament ist leer',
        error: 'Druck fehlgeschlagen wegen eines Fehlers',
        unknown: 'Druck fehlgeschlagen',
      },
      failedCheck: 'Schau nach Drucker und Platte.',
      pausedTitle: {
        filament_runout: 'Druck pausiert: Das Filament ist leer',
        filament_change: 'Druck pausiert für einen Filamentwechsel',
        error: 'Druck pausiert wegen eines Fehlers',
        unknown: 'Druck pausiert',
      },
      pausedWaiting: 'Der Drucker wartet auf dich.',
      runoutTitle: (what: string) => `Filament leer: ${what}`,
      runoutExternal: 'Externe Spule',
      runoutWaiting: (name: string, percent: string) => `${name} wartet bei ${percent} %.`,
      runoutPrint: 'Der Druck',
      runoutNext: 'Neue Spule einschieben, dann fortsetzen.',
      runoutNextExternal: 'Neues Filament einlegen, dann fortsetzen.',
      printError: (code: string) => `Fehler ${code}.`,
      hmsTitle: 'Druckerfehler',
      hmsNoText: 'Was er bedeutet, zeigt die Druckeransicht.',
      request: (title: string) => `„${title}“`,
      slicedTitle: 'Vom Auftraggeber gesliced',
      slicedBody: (name: string, title: string) => `${name}: „${title}“`,
      slicingDoneTitle: 'Slicen fertig',
      slicingFailedTitle: 'Slicen fehlgeschlagen',
      slicingNotNeededTitle: 'Schon gesliced',
      slicingCancelledTitle: 'Slicen abgebrochen',
      file: (name: string, plate: number) => (plate > 1 ? `${name}, Platte ${plate}` : name),
    },
  },
} satisfies ApiMessages;
