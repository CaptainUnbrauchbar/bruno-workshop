// What the sheet of a person's own slicing holds after "Slice" (slicing for users): the wait for the server (sent, in
// its line with the slicings ahead), then the steps as the admin's view shows them; and the check of the result –
// time, grams and the filament's cost as an estimate, the warnings, and that an admin prints it. Nothing here
// releases or prints: the result waits on hold in the bridge's queue for an admin.

import { Clock, TriangleAlert } from 'lucide-react';
import type { UserSlicing } from '../../../shared/userSlicing';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';
import { formatEuro, formatMinutes, formatNumber } from '../../lib/format';
import { formatElapsed, secondsSince } from '../../lib/slicing';
import { NotTaken } from './AuthorSettings';
import { FilamentAmounts, type FilamentAmount } from './FilamentAmounts';
import { OthersLine } from './OthersLine';
import { SlicingProgress } from './SlicingSheets';

interface ProgressProps {
  slicing: UserSlicing;
  now: number;
  /** Left out for a slicing somebody else started: there is no cancelling it then. */
  onCancel?: () => void;
  cancelling: boolean;
}

export function UserSlicingProgress({ slicing, now, onCancel, cancelling }: ProgressProps) {
  const t = useT();
  const u = t.userSlicing.progress;
  const p = t.slicing.progress;
  // Whose slicing it is gets the push when it is done.
  const note = onCancel ? u.keepsRunning : p.keepsRunning;
  if (slicing.status === 'requested' || slicing.status === 'waiting') {
    const elapsed = formatElapsed(secondsSince(slicing.status_since, now));
    const line =
      slicing.status === 'requested' ? u.requested : u.waiting(Math.max(0, (slicing.position ?? 1) - 1));
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <span className="led led-queued">{t.userSlicing.card.status[slicing.status]}</span>
          <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold">{p.title}</h2>
          <span className="figure text-2xl font-semibold text-accent-ink" aria-label={elapsed}>
            {elapsed}
          </span>
        </div>
        <div className="layer-bar layer-bar-activity">
          <i style={{ '--p': '100%' } as React.CSSProperties} />
        </div>
        <p className="flex items-center gap-2 text-[15px] font-medium" role="status">
          <Clock className="size-4 shrink-0 text-accent-ink" aria-hidden />
          {line}
        </p>
        <p className="muted text-[13px]">{note}</p>
        {onCancel && (
          <button type="button" className="btn btn-secondary w-full" disabled={cancelling} onClick={onCancel}>
            {p.cancel}
          </button>
        )}
      </div>
    );
  }
  return (
    <SlicingProgress slicing={slicing} now={now} onCancel={onCancel} cancelling={cancelling} note={note} />
  );
}

interface CheckProps {
  slicing: UserSlicing;
  /** The filament as the person chose it ("PETG Black"). */
  filamentLabel: string | null;
  /** Every filament of a print in several; none for one filament. */
  filaments?: readonly FilamentAmount[];
  profileTitle: string;
  profileSupports: string | null;
  mock: boolean;
  /** Whether the request still waits: it can then be sliced again or the result discarded. */
  waiting: boolean;
  /** Whether the person may do so: the slicing is theirs, or they are an admin. */
  mine: boolean;
  onAgain: () => void;
  onDiscard: () => void;
  discarding: boolean;
  /** What of a project was left out. */
  notTaken?: readonly string[];
  /** The project's next plate without a result: then going on with it is the main thing to do. */
  next?: { label: string; onClick: () => void } | null;
}

export function UserSlicingCheck({
  slicing,
  filamentLabel,
  filaments = [],
  profileTitle,
  profileSupports,
  mock,
  waiting,
  mine,
  onAgain,
  onDiscard,
  discarding,
  notTaken = [],
  next = null,
}: CheckProps) {
  const t = useT();
  const c = t.slicing.check;
  const u = t.userSlicing.check;
  const result = slicing.result;
  const minutes = result?.print_time_seconds != null ? result.print_time_seconds / 60 : null;
  const grams = result?.filament_grams ?? null;
  const facts = [
    slicing.copies > 1 || slicing.others.length > 0 ? c.copies(slicing.copies) : null,
    profileSupports,
    result?.layer_count != null ? c.layers(result.layer_count) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const warnings = slicing.warnings.filter((w) => w.code !== 'no_preview');
  const several = filaments.length > 1;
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
          {!several && filamentLabel && <span className="muted text-sm">{filamentLabel}</span>}
        </span>
      </div>
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-[13px]">
          <span className="block font-medium">{profileTitle}</span>
          <span className="muted block">{facts}</span>
          <OthersLine others={slicing.others} />
        </p>
        {slicing.cost_eur !== null && (
          <p className="shrink-0 text-right text-[13px]">
            <span className="figure block font-semibold">{formatEuro(slicing.cost_eur)}</span>
            <span className="muted block text-xs">
              {u.cost} · {u.estimate}
            </span>
          </p>
        )}
      </div>
      {several && <FilamentAmounts filaments={filaments} changes={slicing.filament_changes} />}
      {slicing.outdated && (
        <div className="flex items-start gap-3 rounded-field bg-warn-soft p-3 text-warn" role="status">
          <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
          <p className="text-[13px] font-medium">{u.outdated[slicing.outdated]}</p>
        </div>
      )}
      <NotTaken entries={notTaken} />
      {warnings.map((warning) => (
        <div
          key={`${warning.code}:${warning.detail ?? ''}`}
          className="rounded-field bg-warn-soft p-3 text-warn"
        >
          <p className="text-[13px] font-medium">{warning.message}</p>
        </div>
      ))}
      {mock && <p className="muted text-xs">{c.mock}</p>}
      {slicing.status === 'discarded' ? (
        <p className="muted text-[13px]">{u.discarded}</p>
      ) : (
        <p className="text-[13px] font-medium text-ok">
          {!waiting ? u.printing : next ? u.readyPlate : u.ready}
        </p>
      )}
      {next && (
        <button type="button" className="btn btn-primary w-full" onClick={next.onClick}>
          {next.label}
        </button>
      )}
      {waiting && mine && (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            className={cn('btn', next ? 'btn-secondary' : 'btn-primary')}
            onClick={onAgain}
          >
            {u.sliceAgain}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={discarding || slicing.status === 'discarded'}
            onClick={onDiscard}
          >
            {u.discard}
          </button>
        </div>
      )}
    </div>
  );
}
