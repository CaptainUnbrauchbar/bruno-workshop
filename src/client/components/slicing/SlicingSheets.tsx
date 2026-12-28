// What the sheet of the slicing view holds after "Slice": the progress on the server (OrcaSlicer reports no
// percentage, so the state, the bytes fetched and the time since the state began), a failure with OrcaSlicer's own
// words, and the check of the result. The result is a job on hold in the bridge's queue: releasing it, with its
// pre-flight and the plate's confirmation, happens in the queue, never here.

import { TriangleAlert } from 'lucide-react';
import { Link } from 'react-router';
import type { Slicing } from '../../../shared/bridgeSlicing';
import type { SlicingJobState } from '../../api/slicingQueries';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';
import { formatBytes, formatMinutes, formatNumber } from '../../lib/format';
import { formatElapsed, PROGRESS_STEPS, secondsSince, stepState } from '../../lib/slicing';
import { FilamentAmounts, type FilamentAmount } from './FilamentAmounts';
import { NotTaken } from './AuthorSettings';
import { OthersLine } from './OthersLine';
import { lostColours, slicingFailure } from './ProjectSetup';

interface ProgressProps {
  /** The admin's slicing, or one through the app (slicing for users: the same fields). */
  slicing: Pick<Slicing, 'status' | 'status_since' | 'fetched_bytes' | 'total_bytes'>;
  now: number;
  /** Left out: no way to cancel it here (somebody else's). */
  onCancel?: () => void;
  cancelling: boolean;
  /** Whether it can be cancelled; by default while it fetches or slices. */
  cancellable?: boolean;
  /** Shown in place of "keeps running on the server". */
  note?: string;
}

export function SlicingProgress({ slicing, now, onCancel, cancelling, cancellable, note }: ProgressProps) {
  const t = useT();
  const p = t.slicing.progress;
  const elapsed = formatElapsed(secondsSince(slicing.status_since, now));
  const fetching = slicing.status === 'fetching';
  const percent =
    fetching && slicing.total_bytes && slicing.fetched_bytes !== null
      ? Math.min(100, (slicing.fetched_bytes / slicing.total_bytes) * 100)
      : null;
  const stateWord = (state: 'done' | 'running' | 'waiting', step: (typeof PROGRESS_STEPS)[number]) =>
    state === 'done'
      ? p.states.done
      : state === 'running'
        ? p.states[step as keyof typeof p.states]
        : p.states.waiting;
  const canCancel = cancellable ?? (slicing.status === 'fetching' || slicing.status === 'slicing');
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <span className="led led-printing led-live">
          {p.states[slicing.status as keyof typeof p.states] ?? slicing.status}
        </span>
        <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold">{p.title}</h2>
        <span className="figure text-2xl font-semibold text-accent-ink" aria-label={elapsed}>
          {elapsed}
        </span>
      </div>
      <div className={cn('layer-bar', percent === null && 'layer-bar-activity')}>
        <i style={{ '--p': `${percent ?? 100}%` } as React.CSSProperties} />
      </div>
      <ol className="space-y-2">
        {PROGRESS_STEPS.map((step) => {
          const state = stepState(step, slicing.status);
          const extra =
            step === 'fetching' && slicing.total_bytes !== null
              ? state === 'done'
                ? formatBytes(slicing.total_bytes)
                : p.bytes(formatBytes(slicing.fetched_bytes ?? 0), formatBytes(slicing.total_bytes))
              : state === 'running'
                ? elapsed
                : null;
          return (
            <li key={step} className="grid grid-cols-[7.5rem_1fr_auto] items-baseline gap-2">
              <span
                className={cn(
                  'led',
                  state === 'done'
                    ? 'led-done'
                    : state === 'running'
                      ? 'led-printing led-live'
                      : 'led-queued',
                )}
              >
                {stateWord(state, step)}
              </span>
              <span className={cn('text-[15px]', state === 'waiting' && 'text-muted')}>
                {p.steps[step as keyof typeof p.steps]}
              </span>
              <span className="figure muted text-xs">{extra}</span>
            </li>
          );
        })}
      </ol>
      <p className="muted text-[13px]">{canCancel ? (note ?? p.keepsRunning) : p.noCancel}</p>
      {onCancel && (
        <button
          type="button"
          className="btn btn-secondary w-full"
          disabled={!canCancel || cancelling}
          onClick={onCancel}
        >
          {p.cancel}
        </button>
      )}
    </div>
  );
}

export function SlicingFailed({
  slicing,
  calm,
  onBack,
}: {
  slicing: { error: { code: string; message: string; detail: string | null } | null };
  /** For an end that is no fault: its state and title in place of "failed". */
  calm?: { state: string; title: string };
  onBack: () => void;
}) {
  const t = useT();
  const f = t.slicing.failed;
  const own = slicingFailure(slicing.error?.code, t, slicing.error?.detail);
  // Words of its own only for what the text does not say: it names those colours and those numbers itself.
  const said =
    lostColours(slicing.error?.code, slicing.error?.detail) !== null ||
    slicing.error?.code === 'copies_do_not_fit';
  return (
    <div className="space-y-3" role={calm ? 'status' : 'alert'}>
      <div className="flex items-center gap-3">
        <span className={cn('led', calm ? 'led-picked_up' : 'led-rejected')}>{(calm ?? f).state}</span>
        <h2 className="text-[15px] font-semibold">{(calm ?? f).title}</h2>
      </div>
      {slicing.error && <p className="text-[15px]">{own ?? slicing.error.message}</p>}
      {slicing.error?.detail && !said && (
        <p className="figure muted rounded-field border border-line bg-sunk px-3 py-2 text-xs break-words">
          {/* A project's refusal is the server's, not OrcaSlicer's, and so is that a file is no STL. */}
          {!own && slicing.error.code !== 'model_invalid' && f.slicerSays} {slicing.error.detail}
        </p>
      )}
      <button type="button" className="btn btn-primary w-full" onClick={onBack}>
        {f.back}
      </button>
    </div>
  );
}

interface CheckProps {
  slicing: Slicing;
  /** The slot or material it was sliced for; with several filaments they are listed instead. */
  spoolLabel: string | null;
  /** Every filament of a print in several; none for one filament. */
  filaments?: readonly FilamentAmount[];
  /** What is in the AMS is known: a spool that is not says so. */
  loadedKnown?: boolean;
  /** The spool of a print in one filament that is not in the AMS. */
  notLoaded?: string | null;
  /** Another spool can be chosen. */
  canChange: boolean;
  /** The profile as the summary names it ("0.16 mm High Quality"), and its supports on their own line. */
  profileTitle: string;
  profileSupports: string | null;
  /** The spools that do not hold what the print takes. */
  short: readonly { label: string; left: number; needed: number }[];
  mock: boolean;
  /** Where the result's job stands; `undefined` while not known yet. */
  jobState: SlicingJobState | undefined;
  onOtherSpool: () => void;
  /** What of a project was left out. */
  notTaken?: readonly string[];
  /** The project's next plate without a result. */
  next?: { label: string; onClick: () => void } | null;
}

export function SlicingCheck({
  slicing,
  spoolLabel,
  filaments = [],
  loadedKnown = false,
  notLoaded = null,
  canChange,
  profileTitle,
  profileSupports,
  short,
  mock,
  jobState,
  onOtherSpool,
  notTaken = [],
  next = null,
}: CheckProps) {
  const t = useT();
  const c = t.slicing.check;
  const result = slicing.result;
  const minutes = result?.print_time_seconds != null ? result.print_time_seconds / 60 : null;
  const grams = result?.filament_grams ?? null;
  const copies = slicing.copies ?? 1;
  const facts = [
    copies > 1 || slicing.others?.length ? c.copies(copies) : null,
    profileSupports,
    result?.layer_count != null ? c.layers(result.layer_count) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const warnings = slicing.warnings.filter((w) => w.code !== 'no_preview');
  const several = filaments.length > 1;
  const otherSpool = several ? c.otherFilaments : c.otherSpool;
  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="figure text-[34px] leading-none font-semibold text-accent-ink">
          {minutes !== null ? formatMinutes(minutes) : '–'}
        </span>
        <span className="figure flex items-baseline gap-2">
          {grams !== null && (
            <span className="text-2xl font-semibold">
              {t.slots.grams(formatNumber(Math.round(grams * 10) / 10))}
            </span>
          )}
          {!several && spoolLabel && <span className="muted text-sm">{spoolLabel}</span>}
        </span>
      </div>
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-[13px]">
          <span className="block font-medium">{profileTitle}</span>
          <span className="muted block">{facts}</span>
          <OthersLine others={slicing.others} />
          {!several && notLoaded && (
            <span className="block text-warn">
              {notLoaded} · {t.slicing.spool.notLoaded}
            </span>
          )}
        </p>
        {short.length === 0 && canChange && (
          <button type="button" className="btn btn-ghost btn-sm -mt-1 -mr-2 shrink-0" onClick={onOtherSpool}>
            {otherSpool}
          </button>
        )}
      </div>
      {several && (
        <FilamentAmounts
          filaments={filaments}
          changes={slicing.filament_changes ?? null}
          loadedKnown={loadedKnown}
        />
      )}
      {short.length > 0 && (
        <div className="flex items-start gap-3 rounded-field bg-warn-soft p-3 text-warn" role="status">
          <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{c.short}</p>
            {short.map(({ label, left, needed }) => (
              <p key={label} className="figure text-xs">
                {c.shortText(label, formatNumber(Math.round(left)), formatNumber(Math.round(needed)))}
              </p>
            ))}
          </div>
          <button type="button" className="btn btn-secondary btn-sm shrink-0" onClick={onOtherSpool}>
            {otherSpool}
          </button>
        </div>
      )}
      <NotTaken entries={notTaken} />
      {warnings.map((warning) => (
        <div
          key={`${warning.code}:${warning.detail ?? ''}`}
          className="rounded-field bg-warn-soft p-3 text-warn"
        >
          <p className="text-[13px] font-medium">{warning.message}</p>
          {/* `replaced_job_kept` says why in its message; its detail is a code (released, started, …). */}
          {warning.detail && warning.code !== 'replaced_job_kept' && (
            <p className="figure mt-0.5 text-xs break-words">{warning.detail}</p>
          )}
        </div>
      ))}
      {mock && <p className="muted text-xs">{c.mock}</p>}
      {slicing.job_id === null || jobState === 'gone' ? (
        <p className="text-[13px] text-warn">{c.jobGone}</p>
      ) : jobState === 'moved_on' ? (
        <>
          <p className="muted text-[13px]">{c.movedOn}</p>
          <Link to="/admin/printer?tab=queue" className="btn btn-secondary w-full">
            {c.openQueue}
          </Link>
        </>
      ) : (
        <>
          <p className="muted text-[13px]">{c.onHold}</p>
          <Link to="/admin/printer?tab=queue" className="btn btn-primary w-full">
            {c.toQueue}
          </Link>
        </>
      )}
      {next && (
        <button type="button" className="btn btn-secondary w-full" onClick={next.onClick}>
          {next.label}
        </button>
      )}
    </div>
  );
}
