// Admin: alle Aufträge nach Drucker und Status, mit Suche und Schnellaktionen. Desktop: Liste und Detail
// (Kind-Route /admin/job/:id) nebeneinander. Filter stehen in der URL (?printer=3d&status=open&q=…).

import { Layers, SearchX } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { Outlet, useLocation, useMatch, useSearchParams } from 'react-router';
import { PRINTERS, PRINTER_LABELS, type Printer } from '../../shared/jobs';
import type { Job, QueueSummary } from '../../shared/schemas';
import { useAllJobs } from '../api/queries';
import { EmptyState } from '../components/EmptyState';
import { PRINTER_ICONS } from '../components/JobBadges';
import { JobCard } from '../components/JobCard';
import { PageHeader } from '../components/PageHeader';
import { CardSkeletons, ErrorState } from '../components/QueryState';
import { SearchBar } from '../components/SearchBar';
import { cn } from '../lib/cn';
import {
  ADMIN_STATUS_FILTERS,
  ADMIN_STATUS_FILTER_LABELS,
  countByStatusFilter,
  filterAdminJobs,
  type AdminJobQuery,
  type AdminStatusFilter,
} from '../lib/jobs';
import { APP_NAME, QUEUE_TITLE } from '../lib/appConfig';

function parseQuery(params: URLSearchParams): AdminJobQuery {
  const printer = params.get('printer');
  const status = params.get('status');
  return {
    printer: printer === '3d' || printer === 'paper' ? printer : 'all',
    status: ADMIN_STATUS_FILTERS.includes(status as AdminStatusFilter)
      ? (status as AdminStatusFilter)
      : 'open',
    q: params.get('q') ?? '',
  };
}

function toParams(query: AdminJobQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.printer !== 'all') params.set('printer', query.printer);
  if (query.status !== 'open') params.set('status', query.status);
  if (query.q) params.set('q', query.q);
  return params;
}

function JobGroup({
  title,
  jobs,
  queues,
  selectedId,
  search,
}: {
  title?: ReactNode;
  jobs: Job[];
  queues: QueueSummary;
  selectedId: string | undefined;
  search: string;
}) {
  return (
    <section className="space-y-2">
      {title && <h2 className="section-title flex items-center gap-2">{title}</h2>}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        {jobs.map((job) => (
          <JobCard
            key={job.id}
            job={job}
            queues={queues}
            to={`/admin/job/${job.id}${search}`}
            selected={selectedId === String(job.id)}
            showOwner
            adminActions
            isFirst={job.queue_position === 1}
            isLast={job.queue_position !== null && job.queue_position === queues[job.printer].waiting}
          />
        ))}
      </div>
    </section>
  );
}

export function AdminQueuePage() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const detail = useMatch('/admin/job/:id');
  const selectedId = detail?.params.id;
  const { data, isPending, isError, error, refetch } = useAllJobs();
  const query = parseQuery(params);
  const { printer, status, q } = query;
  const filtered = useMemo(
    () => (data ? filterAdminJobs(data.jobs, { printer, status, q }) : []),
    [data, printer, status, q],
  );
  const counts = useMemo(() => countByStatusFilter(data?.jobs ?? [], printer), [data, printer]);

  const update = (patch: Partial<AdminJobQuery>) =>
    setParams(toParams({ ...query, ...patch }), { replace: true, preventScrollReset: true });

  const queues = data?.queues;
  const waiting = queues ? queues['3d'].waiting + queues.paper.waiting : 0;
  const printing = queues ? queues['3d'].printing + queues.paper.printing : 0;
  const subtitle = isPending ? 'Lade …' : `${waiting} warten · ${printing} im Druck`;

  let content: ReactNode;
  if (isPending) content = <CardSkeletons />;
  else if (isError) content = <ErrorState error={error} onRetry={() => void refetch()} />;
  else if (filtered.length === 0)
    content = (
      <EmptyState
        icon={q ? SearchX : Layers}
        title={q ? 'Nichts gefunden' : 'Keine Aufträge'}
        action={
          (q || status !== 'open' || printer !== 'all') && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => update({ q: '', status: 'open', printer: 'all' })}
            >
              Filter zurücksetzen
            </button>
          )
        }
      >
        {q ? <>Kein Auftrag passt zu „{q}“.</> : 'In dieser Ansicht gibt es gerade nichts zu tun.'}
      </EmptyState>
    );
  else if (printer === 'all' && (status === 'open' || status === 'queued'))
    // Plätze gelten je Drucker: getrennt anzeigen.
    content = PRINTERS.map((p) => {
      const jobs = filtered.filter((j) => j.printer === p);
      if (jobs.length === 0) return null;
      const Icon = PRINTER_ICONS[p];
      return (
        <JobGroup
          key={p}
          title={
            <>
              <Icon className="size-4" aria-hidden />
              {PRINTER_LABELS[p]}
            </>
          }
          jobs={jobs}
          queues={data.queues}
          selectedId={selectedId}
          search={location.search}
        />
      );
    });
  else
    content = (
      <JobGroup jobs={filtered} queues={data.queues} selectedId={selectedId} search={location.search} />
    );

  return (
    <div className="lg:flex lg:items-start">
      <section className={cn('min-w-0 flex-1', detail && 'hidden lg:block')} aria-label="Warteschlange">
        <title>{`${QUEUE_TITLE} · ${APP_NAME}`}</title>
        <PageHeader title={QUEUE_TITLE} subtitle={subtitle} />
        <div className="space-y-3 px-3 pb-3 lg:px-6">
          <div
            role="radiogroup"
            aria-label="Drucker"
            className="grid grid-cols-3 gap-1 rounded-2xl bg-stone-200 p-1 dark:bg-stone-800"
          >
            {(['all', ...PRINTERS] as const).map((value) => {
              const active = printer === value;
              const count = value === 'all' ? waiting : queues ? queues[value as Printer].waiting : 0;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => update({ printer: value })}
                  className={cn(
                    'btn btn-sm min-h-11 rounded-xl px-2',
                    active
                      ? 'bg-white text-stone-900 shadow-sm dark:bg-stone-950 dark:text-stone-100'
                      : 'text-stone-600 hover:bg-white/50 dark:text-stone-400 dark:hover:bg-stone-900/50',
                  )}
                >
                  <span className="truncate">{value === 'all' ? 'Alle' : PRINTER_LABELS[value]}</span>
                  {count > 0 && <span className="muted text-xs tabular-nums">{count}</span>}
                </button>
              );
            })}
          </div>
          <SearchBar
            value={q}
            onChange={(value) => update({ q: value })}
            placeholder="Suchen: Titel, Name, Datei …"
          />
          <div
            className="scrollbar-none -mx-3 flex gap-2 overflow-x-auto px-3 lg:-mx-6 lg:flex-wrap lg:overflow-visible lg:px-6"
            role="toolbar"
            aria-label="Status"
          >
            {ADMIN_STATUS_FILTERS.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={status === value}
                className={cn('chip', status === value && 'chip-active')}
                onClick={() => update({ status: value })}
              >
                {ADMIN_STATUS_FILTER_LABELS[value]}
                <span className="text-xs tabular-nums opacity-70">{counts[value]}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-5 px-3 pb-8 lg:px-6">{content}</div>
      </section>

      {detail && (
        <aside className="lg:sticky lg:top-0 lg:h-dvh lg:w-[30rem] lg:shrink-0 lg:overflow-y-auto lg:border-l lg:border-stone-200 lg:bg-white dark:lg:border-stone-800 dark:lg:bg-stone-900">
          <Outlet />
        </aside>
      )}
    </div>
  );
}
