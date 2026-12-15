// Admin: all jobs by printer and status, with search and quick actions. Desktop: list and detail
// (child route /admin/job/:id) side by side. The filters are in the URL (?printer=3d&status=open&q=…).

import { Layers, SearchX } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { Outlet, useLocation, useMatch, useSearchParams } from 'react-router';
import { PRINTERS, type Printer } from '../../shared/jobs';
import type { Job, QueueSummary } from '../../shared/schemas';
import { useAllJobs } from '../api/queries';
import { EmptyState } from '../components/EmptyState';
import { PRINTER_ICONS } from '../components/JobBadges';
import { JobCard } from '../components/JobCard';
import { PageHeader } from '../components/PageHeader';
import { CardSkeletons, ErrorState } from '../components/QueryState';
import { SearchBar } from '../components/SearchBar';
import { useT } from '../i18n';
import { appName, queueTitle } from '../lib/appConfig';
import { cn } from '../lib/cn';
import {
  ADMIN_STATUS_FILTERS,
  countByStatusFilter,
  filterAdminJobs,
  type AdminJobQuery,
  type AdminStatusFilter,
} from '../lib/jobs';
import { neighbourTab } from '../lib/swipe';
import { useSwipe } from '../lib/useSwipeTabs';

/** The printer tabs at the top of the queue, in their visible order. */
const PRINTER_TABS = ['all', ...PRINTERS] as const;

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
  meta,
  jobs,
  queues,
  selectedId,
  search,
}: {
  title?: ReactNode;
  /** Small figure next to the title (waiting jobs). */
  meta?: ReactNode;
  jobs: Job[];
  queues: QueueSummary;
  selectedId: string | undefined;
  search: string;
}) {
  return (
    <section className="space-y-2">
      {title && (
        <div className="flex items-center gap-2.5 border-b-2 border-ink px-1 pb-1.5">
          <h2 className="flex flex-1 items-center gap-2 text-lg font-semibold">{title}</h2>
          {meta && <span className="figure muted text-xs">{meta}</span>}
        </div>
      )}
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
  const t = useT();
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

  // On a phone a horizontal swipe on the list goes to the neighbouring printer tab (left = next); not while a
  // job's detail covers the list.
  useSwipe((step) => {
    const next = neighbourTab(PRINTER_TABS, PRINTER_TABS.indexOf(printer), step);
    if (next) update({ printer: next });
  }, !detail);

  const queues = data?.queues;
  const waiting = queues ? queues['3d'].waiting + queues.paper.waiting : 0;
  const printing = queues ? queues['3d'].printing + queues.paper.printing : 0;
  const subtitle = isPending ? t.common.loading : t.queue.subtitle(waiting, printing);

  let content: ReactNode;
  if (isPending) content = <CardSkeletons />;
  else if (isError) content = <ErrorState error={error} onRetry={() => void refetch()} />;
  else if (filtered.length === 0)
    content = (
      <EmptyState
        icon={q ? SearchX : Layers}
        title={q ? t.queue.nothingFound : t.queue.noJobs}
        action={
          (q || status !== 'open' || printer !== 'all') && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => update({ q: '', status: 'open', printer: 'all' })}
            >
              {t.queue.resetFilters}
            </button>
          )
        }
      >
        {q ? t.queue.noMatch(q) : t.queue.nothingToDo}
      </EmptyState>
    );
  else if (printer === 'all' && (status === 'open' || status === 'queued'))
    // Places count per printer: show them separately.
    content = PRINTERS.map((p) => {
      const jobs = filtered.filter((j) => j.printer === p);
      if (jobs.length === 0) return null;
      const Icon = PRINTER_ICONS[p];
      return (
        <JobGroup
          key={p}
          title={
            <>
              <Icon className="size-5" aria-hidden />
              {t.api.printer[p]}
            </>
          }
          meta={`${data.queues[p].waiting} ${t.queueCards.waiting(data.queues[p].waiting)}`}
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
      <section className={cn('min-w-0 flex-1', detail && 'hidden lg:block')} aria-label={queueTitle()}>
        <title>{`${queueTitle()} · ${appName()}`}</title>
        <PageHeader title={queueTitle()} subtitle={subtitle} />
        <div className="space-y-3 px-3 pb-3 lg:px-6">
          <div
            role="radiogroup"
            aria-label={t.queue.printer}
            className="relative grid grid-cols-3 gap-0.5 rounded-[9px] bg-sunk p-[3px]"
          >
            {/* One pill under the chosen printer that slides over to the next choice. */}
            <span
              aria-hidden
              className="absolute inset-y-[3px] left-[3px] rounded-[7px] bg-surface shadow-[0_1px_0_var(--line-strong)] motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out"
              style={{
                width: `calc((100% - 10px) / ${PRINTER_TABS.length})`,
                transform: `translateX(calc(${PRINTER_TABS.indexOf(printer)} * (100% + 2px)))`,
              }}
            />
            {PRINTER_TABS.map((value) => {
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
                    'btn btn-sm relative min-h-11 rounded-[7px] px-2',
                    active ? 'text-ink' : 'text-ink-2 hover:text-ink',
                  )}
                >
                  <span className="truncate">{value === 'all' ? t.queue.all : t.api.printer[value]}</span>
                  {count > 0 && <span className="muted text-xs tabular-nums">{count}</span>}
                </button>
              );
            })}
          </div>
          <SearchBar value={q} onChange={(value) => update({ q: value })} placeholder={t.queue.search} />
          <div
            className="scrollbar-none -mx-3 flex gap-2 overflow-x-auto px-3 lg:-mx-6 lg:flex-wrap lg:overflow-visible lg:px-6"
            role="toolbar"
            aria-label={t.queue.status}
          >
            {ADMIN_STATUS_FILTERS.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={status === value}
                className={cn('chip', status === value && 'chip-active')}
                onClick={() => update({ status: value })}
              >
                {t.jobs.filter[value]}
                <span className="text-xs tabular-nums opacity-70">{counts[value]}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-5 px-3 pb-8 lg:px-6">{content}</div>
      </section>

      {detail && (
        <aside className="lg:sticky lg:top-0 lg:h-dvh lg:w-[30rem] lg:shrink-0 lg:overflow-y-auto lg:border-l lg:border-line lg:bg-surface">
          <Outlet />
        </aside>
      )}
    </div>
  );
}
