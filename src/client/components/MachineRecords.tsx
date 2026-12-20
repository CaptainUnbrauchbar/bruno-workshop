// What the printer reported for a request, on its page (admins): its prints with how each ended, the filament
// that was booked for it and whether it came off a spool, and the reports themselves with what each did to the
// request – enough to answer "why is this request back in the queue" without leaving the page.

import type { ReactNode } from 'react';
import type { Machine, MachineJob, MachineUsage } from '../../shared/bridgeChannel';
import type { BridgeReport } from '../../shared/requestProgress';
import { useBridgeReports } from '../api/requestQueries';
import { useLanguage, useT, type Messages } from '../i18n';
import { cn } from '../lib/cn';
import { formatClock, formatEuro, formatMinutes, formatNumber } from '../lib/format';
import { formatPrintErrorCode } from '../../shared/printer';
import { energyText } from '../lib/plug';
import { machineFailureText } from '../lib/requestProgress';
import { Swatch } from './FilamentSelector';

const JOB_LIGHT: Record<MachineJob['state'], string> = {
  printing: 'led-printing led-live',
  completed: 'led-done',
  failed: 'led-rejected',
  cancelled: 'led-picked_up',
};

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <h3 className="lbl px-1">{title}</h3>
      {children}
    </div>
  );
}

function plateOf(plate: number | null, t: Messages): string {
  return plate === null ? t.machineRecords.noPlate : t.machineRecords.plate(formatNumber(plate));
}

function JobRow({ job }: { job: MachineJob }) {
  const t = useT();
  const lang = useLanguage();
  const m = t.machineRecords;
  // The printer's own reason, from the bridge's notice about the failure: the text in the reader's language.
  const printError = job.print_error;
  const errorText = printError?.message?.[lang] || null;
  const errorCode = typeof printError?.code === 'number' ? formatPrintErrorCode(printError.code) : null;
  const energy = energyText(job.energy_wh, job.energy_cost_eur, t, lang);
  const facts = [
    // A job that ended without a start never printed: the request did not move because of it.
    job.started_at === null && job.state !== 'completed' ? m.neverStarted : null,
    job.print_seconds !== null ? m.printTime(formatMinutes(job.print_seconds / 60)) : null,
    job.ended_at !== null
      ? formatClock(job.ended_at)
      : job.started_at !== null
        ? formatClock(job.started_at)
        : null,
    // The print's energy from the smart plug and its cost by the bridge's price per kWh (AP-44).
    energy !== null ? m.energy(energy) : null,
  ].filter((fact): fact is string => fact !== null);
  return (
    <li className="flex flex-col gap-1 px-4 py-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="min-w-0 font-medium">
          {plateOf(job.plate, t)}
          {job.filename && <span className="muted ml-2 text-xs font-normal break-all">{job.filename}</span>}
        </span>
        <span className={cn('led', JOB_LIGHT[job.state])}>{m.jobState[job.state]}</span>
      </div>
      <p className="muted flex flex-wrap gap-x-2 text-xs">
        {job.failure_reason && <span className="text-bad">{machineFailureText(job.failure_reason, t)}</span>}
        {job.outcome && (
          <span className={job.outcome === 'bad' ? 'font-semibold text-bad' : undefined}>
            {m.outcome[job.outcome]}
          </span>
        )}
        {facts.length > 0 && <span className="figure">{facts.join(' · ')}</span>}
      </p>
      {(errorCode || errorText) && (
        <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-bad">
          {errorCode && <span className="figure font-semibold">{errorCode}</span>}
          {errorText && <span className="break-words">{errorText}</span>}
        </p>
      )}
    </li>
  );
}

function UsageRow({ usage }: { usage: MachineUsage }) {
  const t = useT();
  const m = t.machineRecords;
  const name = usage.spool_name ?? usage.material ?? m.unknownSpool;
  const amount = [
    m.grams(formatNumber(usage.grams)),
    usage.cost_eur !== null ? formatEuro(usage.cost_eur) : null,
  ].filter((part): part is string => part !== null);
  return (
    <li className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2">
      <span className="flex min-w-0 items-center gap-2">
        <Swatch hex={usage.color_hex} className="size-5" />
        <span className="min-w-0 truncate font-medium">{name}</span>
      </span>
      <span className="flex items-center gap-2">
        <span className="figure text-sm">{amount.join(' · ')}</span>
        <span className={cn('badge', usage.status === 'booked' ? 'badge-done' : 'badge-rejected')}>
          {m.usageStatus[usage.status]}
        </span>
      </span>
    </li>
  );
}

/** What a report did: the status before and after, "no change", or why it was ignored. */
function reportEffect(report: BridgeReport, t: Messages): { text: string; tone: string } {
  const m = t.machineRecords;
  if (report.result === 'ignored') {
    const known = report.reason as keyof typeof m.ignored | null;
    return { text: (known && m.ignored[known]) || m.ignoredOther, tone: 'text-warn' };
  }
  if (report.status_before && report.status_after && report.status_before !== report.status_after) {
    return {
      text: m.change(t.api.status[report.status_before], t.api.status[report.status_after]),
      tone: 'text-ink',
    };
  }
  return { text: m.noChange, tone: 'text-muted' };
}

function ReportRow({ report }: { report: BridgeReport }) {
  const t = useT();
  const m = t.machineRecords;
  const type = report.type as keyof typeof m.reportType;
  const effect = reportEffect(report, t);
  const facts = [
    report.plate !== null ? m.plate(formatNumber(report.plate)) : null,
    report.open_jobs !== null && report.open_jobs > 0 ? m.openJobs(report.open_jobs) : null,
  ].filter((fact): fact is string => fact !== null);
  return (
    <li className="flex flex-col gap-0.5 px-4 py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="min-w-0 text-sm font-medium">{m.reportType[type] ?? report.type}</span>
        <time className="figure muted text-xs" dateTime={report.occurred_at}>
          {formatClock(report.occurred_at)}
        </time>
      </div>
      <p className="flex flex-wrap gap-x-2 text-xs">
        <span className={cn('font-semibold', effect.tone)}>{effect.text}</span>
        {report.failure_reason && (
          <span className="text-bad">{machineFailureText(report.failure_reason, t)}</span>
        )}
        {report.outcome === 'good' || report.outcome === 'bad' ? (
          <span className="muted">{m.outcome[report.outcome]}</span>
        ) : null}
        {facts.length > 0 && <span className="figure muted">{facts.join(' · ')}</span>}
      </p>
    </li>
  );
}

export function MachineRecords({ jobId, machine }: { jobId: number; machine: Machine | undefined }) {
  const t = useT();
  const lang = useLanguage();
  const m = t.machineRecords;
  const { data: reports, isError } = useBridgeReports(jobId, true);
  const jobs = machine?.jobs ?? [];
  const usage = machine?.usage ?? [];
  // A request the printer never said anything about has no such section.
  if (jobs.length === 0 && usage.length === 0 && (reports?.length ?? 0) === 0) return null;

  const totals = machine?.totals;
  const energyTotal =
    totals && jobs.length > 1 ? energyText(totals.energy_wh, totals.energy_cost_eur, t, lang) : null;
  return (
    <section className="space-y-2" aria-label={m.title}>
      <h2 className="section-title">{m.title}</h2>
      <div className="space-y-3">
        {jobs.length > 0 && (
          <Group title={m.jobs}>
            <ul className="card divide-y divide-stone-200 dark:divide-stone-800">
              {jobs.map((job) => (
                <JobRow key={job.job_id} job={job} />
              ))}
              {energyTotal && (
                <li className="figure muted px-4 py-2 text-right text-xs">{m.energyTotal(energyTotal)}</li>
              )}
            </ul>
          </Group>
        )}

        <Group title={m.usage}>
          {usage.length > 0 ? (
            <ul className="card divide-y divide-stone-200 dark:divide-stone-800">
              {usage.map((entry) => (
                <UsageRow key={entry.id} usage={entry} />
              ))}
              {usage.length > 1 && totals && (
                <li className="figure muted px-4 py-2 text-right text-xs">
                  {m.total(
                    formatNumber(totals.grams),
                    totals.filament_cost_eur !== null ? formatEuro(totals.filament_cost_eur) : null,
                  )}
                </li>
              )}
            </ul>
          ) : (
            <p className="muted card p-4 text-sm">{m.usageNone}</p>
          )}
        </Group>

        {isError && <p className="muted px-1 text-sm">{m.loadFailed}</p>}
        {reports && reports.length > 0 && (
          <details className="card">
            <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium">
              {m.reports(reports.length)}
            </summary>
            <ol className="divide-y divide-stone-200 border-t border-line dark:divide-stone-800">
              {reports.map((report) => (
                <ReportRow key={report.id} report={report} />
              ))}
            </ol>
          </details>
        )}
      </div>
    </section>
  );
}
