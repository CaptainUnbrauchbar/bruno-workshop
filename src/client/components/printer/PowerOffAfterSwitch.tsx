// The switch "power off after the print" (AP-44, owner 2026-12-19): in the plate sheet with the job to start (sent
// with its release), and live on every job that has not ended – the queue's cards, the sheet's job that starts next
// and the status block of the job at work, also while it prints (`PUT /api/jobs/{id}/power-off-after`). Shown only
// when the bridge has a plug and its jobs carry the field (`powerOffAfterOffered`, `client/lib/powerOffAfter.ts`).
// The status block keeps the row's place while it waits for the queue, and for a print not from the queue it holds
// a muted line instead of the switch (`PowerOffAfterNote`): nothing below it moves.

import { LoaderCircle, Power } from 'lucide-react';
import { useId } from 'react';
import type { BridgeJob } from '../../../shared/bridge';
import { useBridgeJobPowerOffAfter } from '../../api/bridgeQueries';
import { useT } from '../../i18n';
import type { BridgeSettings } from '../../lib/bridge';
import { bridgeActionErrorMessage } from '../../lib/bridgeQueue';
import { cn } from '../../lib/cn';
import { powerOffAfterShown } from '../../lib/powerOffAfter';
import { toast } from '../../lib/toast';

const ROW =
  'flex min-h-11 w-full items-center gap-3 rounded-field bg-sunk px-3.5 py-2.5 text-left inset-ring inset-ring-line';

interface PowerOffAfterToggleProps {
  /** `null`: not known yet (the queue has not answered) – no change possible, a spinner in the knob. */
  checked: boolean | null;
  onChange: (value: boolean) => void;
  /** The value is on its way to the bridge: a spinner in the knob, no second change. */
  busy?: boolean;
  disabled?: boolean;
  /** Another job is released to follow: while on, the switch says the bridge skips the off (`otherJobReleased`). */
  othersReleased?: boolean;
  className?: string;
}

/** The row itself: one switch with the hint under its label; the whole row is the touch target. */
export function PowerOffAfterToggle({
  checked,
  onChange,
  busy = false,
  disabled = false,
  othersReleased = false,
  className,
}: PowerOffAfterToggleProps) {
  const t = useT();
  const labelId = useId();
  const hintId = useId();
  const unknown = checked === null;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked === true}
      aria-labelledby={labelId}
      aria-describedby={hintId}
      aria-busy={busy || unknown || undefined}
      disabled={disabled || busy || unknown}
      onClick={() => onChange(checked !== true)}
      className={cn(ROW, 'transition hover:bg-raised', disabled && 'opacity-60', className)}
    >
      <Power className={cn('size-4 shrink-0', checked ? 'text-accent-ink' : 'text-muted')} aria-hidden />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span id={labelId} className="text-sm font-medium text-ink">
          {t.plug.powerOffAfter}
        </span>
        <span id={hintId} className="muted flex flex-col text-xs">
          <span>{t.plug.powerOffAfterHint}</span>
          {checked && othersReleased && <span>{t.plug.powerOffAfterSkipped}</span>}
        </span>
      </span>
      <span className={cn('toggle shrink-0', checked && 'toggle-on')} aria-hidden>
        <span>{(busy || unknown) && <LoaderCircle className="size-3 animate-spin text-stone-500" />}</span>
      </span>
    </button>
  );
}

/**
 * The row without a switch, in the switch's place and size: the label and a muted line why there is none (a print
 * that did not come from the queue). The knob's place stays empty, so the text wraps as the switch's would.
 */
export function PowerOffAfterNote({ note, className }: { note: string; className?: string }) {
  const t = useT();
  return (
    <div className={cn(ROW, className)}>
      <Power className="size-4 shrink-0 text-muted" aria-hidden />
      <p className="m-0 flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium text-ink">{t.plug.powerOffAfter}</span>
        <span className="muted text-xs">{note}</span>
      </p>
      <span className="toggle invisible shrink-0" aria-hidden />
    </div>
  );
}

interface JobPowerOffAfterSwitchProps {
  job: BridgeJob;
  settings: BridgeSettings;
  revision: number;
  disabled?: boolean;
  /** Another job is released to follow (`otherJobReleased`). */
  othersReleased?: boolean;
  className?: string;
}

/** The switch of a job on the bridge: every change goes to the bridge at once; a refusal shows the bridge's text. */
export function JobPowerOffAfterSwitch({
  job,
  settings,
  revision,
  disabled,
  othersReleased,
  className,
}: JobPowerOffAfterSwitchProps) {
  const t = useT();
  const mutation = useBridgeJobPowerOffAfter(settings, revision);
  const pending = mutation.isPending ? mutation.variables : undefined;
  return (
    <PowerOffAfterToggle
      checked={powerOffAfterShown(job, pending)}
      busy={mutation.isPending}
      disabled={disabled}
      othersReleased={othersReleased}
      className={className}
      onChange={(value) =>
        mutation.mutate(
          { id: job.id, value },
          { onError: (err) => toast.error(bridgeActionErrorMessage(err, t, window.location.origin)) },
        )
      }
    />
  );
}
