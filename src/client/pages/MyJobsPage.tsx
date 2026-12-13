// Eigene Aufträge mit Platz in der Warteschlange. Auf dem Desktop stehen Liste und Detail (Kind-Route
// /job/:id) nebeneinander.

import { Inbox, PackageCheck, Plus } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { Link, Outlet, useMatch } from 'react-router';
import { useCurrentUser, useMyJobs } from '../api/queries';
import { EmptyState } from '../components/EmptyState';
import { JobCard } from '../components/JobCard';
import { PageHeader } from '../components/PageHeader';
import { PushBanner } from '../components/PushSettings';
import { CardSkeletons, ErrorState } from '../components/QueryState';
import { QueueSummaryCards } from '../components/QueueSummaryCards';
import { cn } from '../lib/cn';
import { groupMyJobs } from '../lib/jobs';
import { APP_NAME } from '../lib/appConfig';

const CLOSED_PREVIEW = 5;

export function MyJobsPage() {
  const user = useCurrentUser();
  const detail = useMatch('/job/:id');
  const selectedId = detail?.params.id;
  const { data, isPending, isError, error, refetch } = useMyJobs();
  const { open, closed } = useMemo(() => groupMyJobs(data?.jobs ?? []), [data]);
  const [showAllClosed, setShowAllClosed] = useState(false);
  const readyCount = open.filter((j) => j.status === 'done').length;

  let content: ReactNode;
  if (isPending) content = <CardSkeletons />;
  else if (isError) content = <ErrorState error={error} onRetry={() => void refetch()} />;
  else if (data.jobs.length === 0)
    content = (
      <EmptyState
        icon={Inbox}
        title="Noch keine Aufträge"
        action={
          <Link to="/job/new" className="btn btn-primary">
            <Plus className="size-5" aria-hidden />
            Ersten Auftrag einreichen
          </Link>
        }
      >
        Beschreibe, was gedruckt werden soll, und häng Links, STL-Dateien oder Fotos an. Hier siehst du dann,
        wann du dran bist.
      </EmptyState>
    );
  else
    content = (
      <>
        {readyCount > 0 && (
          <div
            role="status"
            className="flex items-center gap-3 rounded-2xl bg-emerald-100 p-3 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
          >
            <PackageCheck className="size-6 shrink-0" aria-hidden />
            <p className="text-sm font-medium">
              {readyCount === 1 ? 'Ein Auftrag ist fertig' : `${readyCount} Aufträge sind fertig`} und kann
              abgeholt werden.
            </p>
          </div>
        )}
        <section className="space-y-2" aria-labelledby="open-heading">
          <h2 id="open-heading" className="section-title">
            Offen
          </h2>
          {open.length === 0 ? (
            <p className="muted card p-4 text-sm">Gerade nichts offen.</p>
          ) : (
            <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
              {open.map((job) => (
                <JobCard
                  key={job.id}
                  job={job}
                  queues={data.queues}
                  to={`/job/${job.id}`}
                  selected={selectedId === String(job.id)}
                />
              ))}
            </div>
          )}
        </section>
        {closed.length > 0 && (
          <section className="space-y-2" aria-labelledby="closed-heading">
            <h2 id="closed-heading" className="section-title">
              Archiv
            </h2>
            <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
              {(showAllClosed ? closed : closed.slice(0, CLOSED_PREVIEW)).map((job) => (
                <JobCard
                  key={job.id}
                  job={job}
                  queues={data.queues}
                  to={`/job/${job.id}`}
                  selected={selectedId === String(job.id)}
                />
              ))}
            </div>
            {!showAllClosed && closed.length > CLOSED_PREVIEW && (
              <button type="button" className="btn btn-ghost w-full" onClick={() => setShowAllClosed(true)}>
                Alle {closed.length} im Archiv anzeigen
              </button>
            )}
          </section>
        )}
      </>
    );

  return (
    <div className="lg:flex lg:items-start">
      <section className={cn('min-w-0 flex-1', detail && 'hidden lg:block')} aria-label="Meine Aufträge">
        <title>{`Meine Aufträge · ${APP_NAME}`}</title>
        <PageHeader
          title="Meine Aufträge"
          subtitle={
            user ? `Hallo ${user.name}${open.length > 0 ? ` · ${open.length} offen` : ''}` : undefined
          }
          actions={
            <Link to="/job/new" className="btn btn-primary btn-sm hidden sm:inline-flex lg:hidden">
              <Plus className="size-4" aria-hidden />
              Neu
            </Link>
          }
        />
        <div className="space-y-5 px-3 pb-28 lg:px-6 lg:pb-8">
          <QueueSummaryCards queues={data?.queues} />
          {data && data.jobs.length > 0 && <PushBanner />}
          {content}
        </div>
        <Link
          to="/job/new"
          className="btn btn-primary btn-icon fixed right-4 bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom)+0.75rem)] z-20 size-14 rounded-2xl shadow-lg sm:hidden"
          aria-label="Neuen Auftrag einreichen"
        >
          <Plus className="size-7" />
        </Link>
      </section>

      {detail && (
        <aside className="lg:sticky lg:top-0 lg:h-dvh lg:w-[30rem] lg:shrink-0 lg:overflow-y-auto lg:border-l lg:border-stone-200 lg:bg-white dark:lg:border-stone-800 dark:lg:bg-stone-900">
          <Outlet />
        </aside>
      )}
    </div>
  );
}
