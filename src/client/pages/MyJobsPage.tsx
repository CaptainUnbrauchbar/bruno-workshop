// One's own jobs with their place in the queue. On the desktop, list and detail (child route /job/:id) stand
// side by side.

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
import { useT } from '../i18n';
import { appName } from '../lib/appConfig';
import { cn } from '../lib/cn';
import { groupMyJobs } from '../lib/jobs';

const CLOSED_PREVIEW = 5;

export function MyJobsPage() {
  const t = useT();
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
        title={t.myJobs.emptyTitle}
        action={
          <Link to="/job/new" className="btn btn-primary">
            <Plus className="size-5" aria-hidden />
            {t.myJobs.emptyAction}
          </Link>
        }
      >
        {t.myJobs.emptyText}
      </EmptyState>
    );
  else
    content = (
      <>
        {readyCount > 0 && (
          <div role="status" className="flex items-center gap-3 rounded-[10px] bg-ok-soft p-3 text-ink">
            <PackageCheck className="size-6 shrink-0" aria-hidden />
            <p className="text-sm font-medium">{t.myJobs.ready(readyCount)}</p>
          </div>
        )}
        <section className="space-y-2" aria-labelledby="open-heading">
          <h2 id="open-heading" className="section-title">
            {t.myJobs.open}
          </h2>
          {open.length === 0 ? (
            <p className="muted card p-4 text-sm">{t.myJobs.nothingOpen}</p>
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
              {t.myJobs.archive}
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
                {t.myJobs.showAllArchive(closed.length)}
              </button>
            )}
          </section>
        )}
      </>
    );

  const isAdmin = user?.role === 'admin';

  return (
    <div className="lg:flex lg:items-start">
      <section className={cn('min-w-0 flex-1', detail && 'hidden lg:block')} aria-label={t.myJobs.title}>
        <title>{`${t.myJobs.title} · ${appName()}`}</title>
        <PageHeader
          title={t.myJobs.title}
          subtitle={user ? t.myJobs.greeting(user.name, open.length) : undefined}
          actions={
            // Friends have “New” in the tab bar; admins, whose tab bar is full, get the button here.
            isAdmin && (
              <Link to="/job/new" className="btn btn-primary btn-sm hidden sm:inline-flex lg:hidden">
                <Plus className="size-4" aria-hidden />
                {t.nav.new}
              </Link>
            )
          }
        />
        <div className="space-y-5 px-3 pb-28 lg:px-6 lg:pb-8">
          <QueueSummaryCards queues={data?.queues} />
          {data && data.jobs.length > 0 && <PushBanner />}
          {content}
        </div>
        {isAdmin && (
          <Link
            to="/job/new"
            className="btn btn-primary btn-icon fixed right-4 bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom)+0.75rem)] z-20 size-14 rounded-[10px] ring-4 ring-ground sm:hidden"
            aria-label={t.myJobs.newJob}
          >
            <Plus className="size-7" />
          </Link>
        )}
      </section>

      {detail && (
        <aside className="lg:sticky lg:top-0 lg:h-dvh lg:w-[30rem] lg:shrink-0 lg:overflow-y-auto lg:border-l lg:border-stone-200 lg:bg-white dark:lg:border-stone-800 dark:lg:bg-stone-900">
          <Outlet />
        </aside>
      )}
    </div>
  );
}
