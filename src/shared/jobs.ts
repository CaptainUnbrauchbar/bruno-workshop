// Fachliche Regeln der Druckaufträge, gemeinsam für Client und Worker: Drucker, Status, Rechte, Dateien.
// Nur ES-Standardbibliothek (keine DOM- oder Workers-APIs). Anzeigenamen stehen in den Wörterbüchern
// (src/shared/i18n/api/ für Status, Drucker, Farbmodus und Dateiart).

// ---------------------------------------------------------------------------------------------------------
// Drucker und Status
// ---------------------------------------------------------------------------------------------------------

export const PRINTERS = ['3d', 'paper'] as const;
export type Printer = (typeof PRINTERS)[number];

export const JOB_STATUSES = ['queued', 'printing', 'done', 'picked_up', 'rejected'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/** Noch nicht abgeschlossen: wartet, wird gedruckt oder liegt zur Abholung bereit. */
export const OPEN_STATUSES: readonly JobStatus[] = ['queued', 'printing', 'done'];
/** Abgeschlossen (Archiv). */
export const CLOSED_STATUSES: readonly JobStatus[] = ['picked_up', 'rejected'];

export function isOpenStatus(status: JobStatus): boolean {
  return OPEN_STATUSES.includes(status);
}

/** Nächster Schritt im normalen Ablauf (für den Schnellknopf in der Admin-Liste). */
export function nextStatus(status: JobStatus): JobStatus | null {
  switch (status) {
    case 'queued':
      return 'printing';
    case 'printing':
      return 'done';
    case 'done':
      return 'picked_up';
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------------------------------------
// Rechte: Besitzer dürfen nur wartende Aufträge ändern; Admins dürfen alles.
// ---------------------------------------------------------------------------------------------------------

export type Role = 'admin' | 'user';

export interface Actor {
  id: number;
  role: Role;
}

interface OwnedJob {
  user_id: number;
  status: JobStatus;
}

export function canViewJob(actor: Actor, job: OwnedJob): boolean {
  return actor.role === 'admin' || actor.id === job.user_id;
}

/** Inhalt und Dateien ändern: Besitzer nur, solange der Auftrag wartet. */
export function canEditJob(actor: Actor, job: OwnedJob): boolean {
  if (actor.role === 'admin') return true;
  return actor.id === job.user_id && job.status === 'queued';
}

/**
 * Löschen: Besitzer nur, solange der Auftrag wartet (zurückziehen). Danach bleibt er dauerhaft im Archiv;
 * nur Admins können ihn noch löschen.
 */
export function canDeleteJob(actor: Actor, job: OwnedJob): boolean {
  if (actor.role === 'admin') return true;
  return actor.id === job.user_id && job.status === 'queued';
}

/** Nachrichten schreiben: Besitzer und Admins, in jedem Status. */
export function canCommentJob(actor: Actor, job: OwnedJob): boolean {
  return canViewJob(actor, job);
}

export const MAX_COMMENT_LENGTH = 2000;

// Zugänge (hier statt in schemas.ts, damit der Client sie ohne zod importieren kann).
export const USER_NAME_MAX = 40;
export const PIN_MIN = 4;
export const PIN_MAX = 32;
/** Admins reach the inventory and all requests: their PIN (or password) needs at least this many characters. */
export const ADMIN_PIN_MIN = 8;

/** Höchstens so viele wartende Aufträge je Person (Schutz vor versehentlichem Spam). */
export const MAX_QUEUED_PER_USER = 20;

// ---------------------------------------------------------------------------------------------------------
// Auftragsdetails
// ---------------------------------------------------------------------------------------------------------

// Material und Farbe sind freie Texte (aus dem Inventar oder eingetippt). Zwei Werte haben eine feste Bedeutung
// und werden als Code gespeichert; die App zeigt sie in der jeweiligen Sprache an (Migration 0004 hat die alten
// deutschen Texte „Keine Ahnung“ und „egal“ umgeschrieben).

/** Material „Keine Ahnung“: Die Person weiß es nicht, der Admin wählt. Gespeichert als Code, angezeigt übersetzt. */
export const MATERIAL_UNDECIDED = 'undecided';
/** Material „Egal“. */
export const MATERIAL_ANY = 'any';
/** Farbe „egal“. */
export const COLOR_ANY = 'any';

export const COLOR_MODES = ['bw', 'color'] as const;
export type ColorMode = (typeof COLOR_MODES)[number];

export const MAX_LINKS = 10;
export const MAX_QUANTITY = 999;

// ---------------------------------------------------------------------------------------------------------
// Dateien
// ---------------------------------------------------------------------------------------------------------

export const FILE_KINDS = ['model', 'image', 'document'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

const MB = 1024 * 1024;

export interface FileRule {
  /** Erlaubte Endungen (klein, ohne Punkt). */
  extensions: readonly string[];
  maxBytes: number;
}

export const FILE_RULES: Record<FileKind, FileRule> = {
  model: { extensions: ['stl', '3mf', 'obj', 'step', 'stp'], maxBytes: 50 * MB },
  // Fotos komprimiert der Browser vorher auf WebP bzw. JPEG (siehe src/client/lib/image.ts).
  image: { extensions: ['webp', 'jpg'], maxBytes: 1 * MB },
  document: { extensions: ['pdf'], maxBytes: 25 * MB },
};

export const MAX_FILES_PER_JOB = 20;

/** Dateien abgeschlossener Aufträge (abgeholt/abgelehnt) werden nach so vielen Tagen gelöscht; der Auftrag bleibt. */
export const FILE_RETENTION_DAYS = 90;

/** Ab wann werden die Dateien eines abgeschlossenen Auftrags gelöscht? `null` = offen oder kein Abschluss. */
export function filePurgeDate(job: { status: JobStatus; status_changed_at: string }): Date | null {
  if (!CLOSED_STATUSES.includes(job.status)) return null;
  const closed = Date.parse(job.status_changed_at);
  if (Number.isNaN(closed)) return null;
  return new Date(closed + FILE_RETENTION_DAYS * 24 * 60 * 60 * 1000);
}

/** Content-Type je Endung; der Worker vertraut nicht dem Content-Type des Browsers. */
export const CONTENT_TYPES: Record<string, string> = {
  stl: 'model/stl',
  '3mf': 'model/3mf',
  obj: 'model/obj',
  step: 'model/step',
  stp: 'model/step',
  webp: 'image/webp',
  jpg: 'image/jpeg',
  pdf: 'application/pdf',
};

/** Endung klein und ohne Punkt, z. B. "Halter.STL" → "stl". Leer, wenn es keine gibt. */
export function fileExtension(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/** Welche Art Datei ist das (nach Endung)? `null` = nicht erlaubt. Fotos zählen erst nach dem Komprimieren. */
export function fileKindForName(name: string): FileKind | null {
  const ext = fileExtension(name);
  for (const kind of FILE_KINDS) {
    if (FILE_RULES[kind].extensions.includes(ext)) return kind;
  }
  return null;
}

const MAX_FILENAME_LENGTH = 120;

/**
 * Sicherer Anzeigename: ohne Pfad, ohne Steuerzeichen und Anführungszeichen, höchstens 120 Zeichen
 * (die Endung bleibt erhalten).
 */
export function sanitizeFilename(name: string): string {
  let base = (name.split(/[\\/]/).pop() ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f"<>|*?:]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (base === '' || base === '.' || base === '..') base = 'datei';
  if (base.length > MAX_FILENAME_LENGTH) {
    const ext = fileExtension(base);
    const suffix = ext ? `.${ext}` : '';
    base = base.slice(0, MAX_FILENAME_LENGTH - suffix.length).trimEnd() + suffix;
  }
  return base;
}

/** Ersetzt die Endung, z. B. nach dem Komprimieren eines Fotos ("IMG_1.HEIC" → "IMG_1.webp"). */
export function replaceExtension(name: string, ext: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return `${dot > 0 ? base.slice(0, dot) : base || 'foto'}.${ext}`;
}

/** URL, unter der der Worker eine Datei ausliefert (der Name dient nur der Lesbarkeit und dem Download). */
export function fileUrl(file: { id: number; filename: string }): string {
  return `/api/files/${file.id}/${encodeURIComponent(file.filename)}`;
}
