// DOM-free logic for the request lists: grouping, sorting, filtering, texts about the queue position.

import { daysUntil, tokenizeSearch } from '../../shared/format';
import {
  CLOSED_STATUSES,
  COLOR_ANY,
  MATERIAL_ANY,
  MATERIAL_UNDECIDED,
  type JobStatus,
  type Printer,
} from '../../shared/jobs';
import type { Job, QueueSummary } from '../../shared/schemas';
import type { Messages } from '../i18n';

const OPEN_ORDER: Record<JobStatus, number> = { done: 0, printing: 1, queued: 2, picked_up: 3, rejected: 3 };

const byTime = (a: string | null, b: string | null) => (a ?? '').localeCompare(b ?? '');

/** Own requests: open ones (ready for pickup → printing → waiting by position) and finished ones (newest first). */
export function groupMyJobs(jobs: Job[]): { open: Job[]; closed: Job[] } {
  const open = jobs
    .filter((j) => !CLOSED_STATUSES.includes(j.status))
    .sort(
      (a, b) =>
        OPEN_ORDER[a.status] - OPEN_ORDER[b.status] ||
        (a.queue_position ?? 0) - (b.queue_position ?? 0) ||
        a.id - b.id,
    );
  const closed = jobs
    .filter((j) => CLOSED_STATUSES.includes(j.status))
    .sort((a, b) => byTime(b.status_changed_at, a.status_changed_at) || b.id - a.id);
  return { open, closed };
}

const QUEUE_ORDER: Record<JobStatus, number> = { printing: 0, queued: 1, done: 2, picked_up: 3, rejected: 3 };

/**
 * Admin order: printing → waiting by position → ready for pickup (waiting longest first) → archive
 * (newest first).
 */
export function sortForQueue(jobs: Job[]): Job[] {
  return [...jobs].sort((a, b) => {
    const order = QUEUE_ORDER[a.status] - QUEUE_ORDER[b.status];
    if (order !== 0) return order;
    if (a.status === 'queued') return (a.queue_position ?? 0) - (b.queue_position ?? 0);
    if (a.status === 'printing' || a.status === 'done')
      return byTime(a.status_changed_at, b.status_changed_at);
    return byTime(b.status_changed_at, a.status_changed_at) || b.id - a.id;
  });
}

export const ADMIN_STATUS_FILTERS = ['open', 'queued', 'printing', 'done', 'closed'] as const;
export type AdminStatusFilter = (typeof ADMIN_STATUS_FILTERS)[number];

export function matchesStatusFilter(status: JobStatus, filter: AdminStatusFilter): boolean {
  switch (filter) {
    case 'open':
      return !CLOSED_STATUSES.includes(status);
    case 'closed':
      return CLOSED_STATUSES.includes(status);
    default:
      return status === filter;
  }
}

function haystack(job: Job): string {
  return [
    `#${job.id}`,
    job.title,
    job.description,
    job.user_name,
    job.material,
    job.color,
    job.paper_size,
    ...job.files.map((f) => f.filename),
    ...job.links.map((l) => `${l.url} ${l.label ?? ''}`),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

export interface AdminJobQuery {
  printer: Printer | 'all';
  status: AdminStatusFilter;
  q: string;
}

export function filterAdminJobs(jobs: Job[], query: AdminJobQuery): Job[] {
  const tokens = tokenizeSearch(query.q);
  return sortForQueue(
    jobs.filter((job) => {
      if (query.printer !== 'all' && job.printer !== query.printer) return false;
      if (!matchesStatusFilter(job.status, query.status)) return false;
      if (tokens.length === 0) return true;
      const text = haystack(job);
      return tokens.every((t) => text.includes(t));
    }),
  );
}

/** Count per status filter (for the chips), for the chosen printer. */
export function countByStatusFilter(
  jobs: Job[],
  printer: Printer | 'all',
): Record<AdminStatusFilter, number> {
  const counts: Record<AdminStatusFilter, number> = { open: 0, queued: 0, printing: 0, done: 0, closed: 0 };
  for (const job of jobs) {
    if (printer !== 'all' && job.printer !== printer) continue;
    for (const filter of ADMIN_STATUS_FILTERS)
      if (matchesStatusFilter(job.status, filter)) counts[filter] += 1;
  }
  return counts;
}

/** Short text about the state: “Position 2 of 5”, “Printing now” … */
export function positionText(job: Job, queues: QueueSummary | undefined, t: Messages): string {
  switch (job.status) {
    case 'queued': {
      const total = queues?.[job.printer].waiting;
      return job.queue_position === null
        ? t.api.status.queued
        : total
          ? t.jobs.placeOf(job.queue_position, total)
          : t.jobs.place(job.queue_position);
    }
    case 'printing':
      return t.jobs.printingNow;
    case 'done':
      return t.jobs.readyNow;
    case 'picked_up':
    case 'rejected':
      return t.api.status[job.status];
  }
}

/** Longer sentence for the detail page (`own`: from the view of the person the request belongs to). */
export function positionSentence(
  job: Job,
  queues: QueueSummary | undefined,
  t: Messages,
  own = true,
): string {
  if (job.status !== 'queued' || job.queue_position === null) return positionText(job, queues, t);
  return t.jobs.sentence({
    position: positionText(job, queues, t),
    printer: t.api.printer[job.printer],
    ahead: job.queue_position - 1,
    own,
    printing: queues?.[job.printer].printing ?? 0,
    viaApi: job.via_api,
  });
}

/** Text about the desired date: “today”, “tomorrow”, “in 5 days”, “2 days overdue”. */
export function describeDue(value: string, t: Messages, now = new Date()): string {
  const days = daysUntil(value, now);
  return days === null ? value : t.jobs.due(days);
}

export type DueTone = 'overdue' | 'soon' | 'normal';

/** How urgent is the desired date? Only for open requests. */
export function dueTone(job: Pick<Job, 'needed_by' | 'status'>, now = new Date()): DueTone | null {
  if (!job.needed_by || CLOSED_STATUSES.includes(job.status) || job.status === 'done') return null;
  const days = daysUntil(job.needed_by, now);
  if (days === null) return null;
  if (days < 0) return 'overdue';
  if (days <= 2) return 'soon';
  return 'normal';
}

/** Material of a request for display: codes (“undecided”, “any”) translated, otherwise as entered. */
export function displayMaterial(value: string, t: Messages): string {
  const key = value.trim().toLowerCase();
  return key === MATERIAL_UNDECIDED ? t.filament.undecided : key === MATERIAL_ANY ? t.filament.any : value;
}

/** Colour of a request for display: code “any” translated. */
export function displayColor(value: string, t: Messages): string {
  return value.trim().toLowerCase() === COLOR_ANY ? t.filament.anyColor : value;
}
