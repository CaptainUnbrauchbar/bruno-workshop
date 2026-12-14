// Domain rules of the print jobs, shared by client and Worker: printers, statuses, permissions, files.
// ES standard library only (no DOM or Workers APIs). Display names are in the catalogs
// (src/shared/i18n/api/ for status, printer, colour mode and kind of file).

// ---------------------------------------------------------------------------------------------------------
// Printers and statuses
// ---------------------------------------------------------------------------------------------------------

export const PRINTERS = ['3d', 'paper'] as const;
export type Printer = (typeof PRINTERS)[number];

export const JOB_STATUSES = ['queued', 'printing', 'done', 'picked_up', 'rejected'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/** Not finished yet: waiting, being printed or ready for pickup. */
export const OPEN_STATUSES: readonly JobStatus[] = ['queued', 'printing', 'done'];
/** Finished (archive). */
export const CLOSED_STATUSES: readonly JobStatus[] = ['picked_up', 'rejected'];

export function isOpenStatus(status: JobStatus): boolean {
  return OPEN_STATUSES.includes(status);
}

/** Next step in the normal flow (for the quick button in the admin list). */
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
// Permissions: owners may only change waiting jobs; admins may do everything.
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

/** Change content and files: owners only while the job is waiting. */
export function canEditJob(actor: Actor, job: OwnedJob): boolean {
  if (actor.role === 'admin') return true;
  return actor.id === job.user_id && job.status === 'queued';
}

/**
 * Delete: owners only while the job is waiting (withdraw). After that it stays in the archive for good;
 * only admins can still delete it.
 */
export function canDeleteJob(actor: Actor, job: OwnedJob): boolean {
  if (actor.role === 'admin') return true;
  return actor.id === job.user_id && job.status === 'queued';
}

/** Write messages: owners and admins, in every status. */
export function canCommentJob(actor: Actor, job: OwnedJob): boolean {
  return canViewJob(actor, job);
}

export const MAX_COMMENT_LENGTH = 2000;

// Accounts (here instead of in schemas.ts, so that the client can import them without zod).
export const USER_NAME_MAX = 40;
export const PIN_MIN = 4;
export const PIN_MAX = 32;
/** Admins reach the inventory and all requests: their PIN (or password) needs at least this many characters. */
export const ADMIN_PIN_MIN = 8;

/** At most this many waiting jobs per person (protection against accidental spam). */
export const MAX_QUEUED_PER_USER = 20;

// ---------------------------------------------------------------------------------------------------------
// Job details
// ---------------------------------------------------------------------------------------------------------

// Material and colour are free text (from the inventory or typed in). Two values have a fixed meaning and are
// stored as a code; the app shows them in the active language (migration 0004 converted the old German texts
// “Keine Ahnung” and “egal”).

/** Material “No idea”: the person does not know, the admin chooses. Stored as a code, shown translated. */
export const MATERIAL_UNDECIDED = 'undecided';
/** Material “Doesn't matter”. */
export const MATERIAL_ANY = 'any';
/** Colour “doesn't matter”. */
export const COLOR_ANY = 'any';

export const COLOR_MODES = ['bw', 'color'] as const;
export type ColorMode = (typeof COLOR_MODES)[number];

export const MAX_LINKS = 10;
export const MAX_QUANTITY = 999;

// ---------------------------------------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------------------------------------

export const FILE_KINDS = ['model', 'image', 'document'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

const MB = 1024 * 1024;

export interface FileRule {
  /** Allowed extensions (lower case, without the dot). */
  extensions: readonly string[];
  maxBytes: number;
}

export const FILE_RULES: Record<FileKind, FileRule> = {
  model: { extensions: ['stl', '3mf', 'obj', 'step', 'stp'], maxBytes: 50 * MB },
  // The browser compresses photos to WebP or JPEG beforehand (see src/client/lib/image.ts).
  image: { extensions: ['webp', 'jpg'], maxBytes: 1 * MB },
  document: { extensions: ['pdf'], maxBytes: 25 * MB },
};

export const MAX_FILES_PER_JOB = 20;

/** Files of finished jobs (picked up/rejected) are deleted after this many days; the job stays. */
export const FILE_RETENTION_DAYS = 90;

/** From when are the files of a finished job deleted? `null` = open or not finished. */
export function filePurgeDate(job: { status: JobStatus; status_changed_at: string }): Date | null {
  if (!CLOSED_STATUSES.includes(job.status)) return null;
  const closed = Date.parse(job.status_changed_at);
  if (Number.isNaN(closed)) return null;
  return new Date(closed + FILE_RETENTION_DAYS * 24 * 60 * 60 * 1000);
}

/** Content-Type per extension; the Worker does not trust the Content-Type of the browser. */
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

/** Extension in lower case and without the dot, e.g. "Halter.STL" → "stl". Empty if there is none. */
export function fileExtension(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/** Which kind of file is this (by extension)? `null` = not allowed. Photos only count after compression. */
export function fileKindForName(name: string): FileKind | null {
  const ext = fileExtension(name);
  for (const kind of FILE_KINDS) {
    if (FILE_RULES[kind].extensions.includes(ext)) return kind;
  }
  return null;
}

const MAX_FILENAME_LENGTH = 120;

/**
 * Safe display name: without a path, without control characters and quotation marks, at most 120 characters
 * (the extension is kept).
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

/** Replaces the extension, e.g. after compressing a photo ("IMG_1.HEIC" → "IMG_1.webp"). */
export function replaceExtension(name: string, ext: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return `${dot > 0 ? base.slice(0, dot) : base || 'foto'}.${ext}`;
}

/** URL under which the Worker serves a file (the name is only for readability and the download). */
export function fileUrl(file: { id: number; filename: string }): string {
  return `/api/files/${file.id}/${encodeURIComponent(file.filename)}`;
}
