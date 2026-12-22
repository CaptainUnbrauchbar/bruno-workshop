// What the printer reported for a request, on its page (admins): its prints with how each ended, the filament
// that was booked for it and whether it came off a spool, and the reports themselves with what each did to the
// request – enough to answer "why is this request back in the queue" without leaving the page. A print whose
// filament ran out says at which layer and how long it waited; "was the spool empty?" stays open on its booking when
// nobody answered while it ran.

import { LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Machine, MachineJob, MachineUsage } from '../../shared/bridgeChannel';
import type { BridgeReport } from '../../shared/requestProgress';
import { errorMessage } from '../api/client';
import { useAnswerBookingRunout, useBridgeReports } from '../api/requestQueries';
import { useLanguage, useT, type Messages } from '../i18n';
import { bookingRunoutFact, bookingRunoutQuestion, runoutHistory, spanText } from '../lib/bookingRunout';
import { cn } from '../lib/cn';
import { formatClock, formatEuro, formatMinutes, formatNumber } from '../lib/format';
import { formatPrintErrorCode, slotCode } from '../../shared/printer';
import { energyText } from '../lib/plug';
import { spoolTitle } from '../lib/runoutNow';
import { machineFailureText } from '../lib/requestProgress';
import { toast } from '../lib/toast';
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

function JobRow({ job, usage }: { job: MachineJob; usage: readonly MachineUsage[] }) {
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
      {runoutHistory(job.job_id, usage, t, lang).map((line, index) => (
        <p key={index} className="m-0 text-xs text-ink-2">
          {line}
        </p>
      ))}
      {(errorCode || errorText) && (
        <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-bad">
          {errorCode && <span className="figure font-semibold">{errorCode}</span>}
          {errorText && <span className="break-words">{errorText}</span>}
        </p>
      )}
    </li>
  );
}

/** "Was the spool empty?" of a booking nobody answered while the print ran: once, an admin. */
function RunoutQuestion({ jobId, usage, left }: { jobId: number; usage: MachineUsage; left: string }) {
  const t = useT();
  const r = t.runoutNow;
  const answer = useAnswerBookingRunout(jobId);
  const question = r.question(spoolTitle(usage.spool_name, usage.spool_code));
  const send = async (empty: boolean) => {
    try {
      const result = await answer.mutateAsync({ booking: usage.id, empty });
      toast.success(result.weight_changed ? r.answered.changed : empty ? r.answered.yes : r.answered.no);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  return (
    <div className="flex w-full flex-col gap-2.5 rounded-field border border-warn/40 bg-warn-soft px-3.5 py-3 text-sm text-ink sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="m-0 font-semibold break-words">{question}</p>
        <span className="text-xs text-ink-2">{r.questionLeft(left)}</span>
      </div>
      <div role="group" aria-label={question} className="grid shrink-0 grid-cols-2 gap-2">
        {[false, true].map((empty) => (
          <button
            key={String(empty)}
            type="button"
            className="btn btn-secondary min-h-11"
            disabled={answer.isPending}
            onClick={() => void send(empty)}
          >
            {answer.isPending && answer.variables.empty === empty && (
              <LoaderCircle className="size-4 animate-spin" aria-hidden />
            )}
            {empty ? r.yes : r.no}
          </button>
        ))}
      </div>
    </div>
  );
}

function UsageRow({ jobId, usage }: { jobId: number; usage: MachineUsage }) {
  const t = useT();
  const lang = useLanguage();
  const m = t.machineRecords;
  const name = usage.spool_name ?? usage.material ?? m.unknownSpool;
  const amount = [
    m.grams(formatNumber(usage.grams)),
    usage.cost_eur !== null ? formatEuro(usage.cost_eur) : null,
  ].filter((part): part is string => part !== null);
  // Which spool and which part of the print: only where a print has more than one part.
  const part = usage.span
    ? [usage.spool_code ?? (usage.slot && slotCode(usage.slot)), spanText(usage.span, t, lang)]
        .filter(Boolean)
        .join(' · ')
    : null;
  const fact = bookingRunoutFact(usage, t, lang);
  const left = bookingRunoutQuestion(usage, lang);
  const title = (
    <span className="flex min-w-0 items-center gap-2">
      <Swatch hex={usage.color_hex} className="size-5" />
      <span className="min-w-0 truncate font-medium">{name}</span>
    </span>
  );
  const grams = <span className="figure shrink-0 text-sm">{amount.join(' · ')}</span>;
  const status = (
    <span className={cn('badge', usage.status === 'booked' ? 'badge-done' : 'badge-rejected')}>
      {m.usageStatus[usage.status]}
    </span>
  );
  return (
    <li className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2">
      {part === null ? (
        <>
          {title}
          <span className="flex items-center gap-2">
            {grams}
            {status}
          </span>
        </>
      ) : (
        <span className="flex w-full flex-col gap-0.5">
          <span className="flex items-center justify-between gap-3">
            {title}
            {grams}
          </span>
          <span className="flex items-center justify-between gap-3">
            <span className="figure muted pl-7 text-xs">{part}</span>
            {status}
          </span>
        </span>
      )}
      {fact && <p className="m-0 w-full pl-7 text-xs text-ink-2">{fact}</p>}
      {left !== null && <RunoutQuestion jobId={jobId} usage={usage} left={left} />}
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
                <JobRow key={job.job_id} job={job} usage={usage} />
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
                <UsageRow key={entry.id} jobId={jobId} usage={entry} />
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
