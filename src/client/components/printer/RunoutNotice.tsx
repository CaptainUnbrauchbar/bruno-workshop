// The filament ran out in the middle of the print (owner's variant B, 2026-12-22): in the job card what happened and
// since when, the question whether the old spool was empty (it blocks nothing and can be changed until the print
// ends), which spool was pushed in when nobody scanned it, and a spool of the same filament in another slot. The same
// facts stand on the touch panel; whoever answers first is seen on both.

import { AlertTriangle, CircleCheck, Info, LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import type { BridgeRunout } from '../../../shared/bridge';
import type { SlotAddress } from '../../api/bridge';
import { useBridgeRunoutAnswer } from '../../api/bridgeQueries';
import { useLanguage, useT } from '../../i18n';
import type { BridgeSettings } from '../../lib/bridge';
import { bridgeActionErrorMessage } from '../../lib/bridgeQueue';
import { cn } from '../../lib/cn';
import { runoutView, type RunoutView } from '../../lib/runoutNow';
import { toast } from '../../lib/toast';
import { SpoolSwatch } from './SpoolSwatch';

const TONE: Record<RunoutView['tone'], { box: string; line: string; icon: string; Icon: typeof Info }> = {
  warn: {
    box: 'border-warn/40 bg-warn-soft',
    line: 'border-warn/40',
    icon: 'text-warn',
    Icon: AlertTriangle,
  },
  ok: { box: 'border-ok/40 bg-ok-soft', line: 'border-ok/30', icon: 'text-ok', Icon: CircleCheck },
  quiet: { box: 'border-line bg-sunk', line: 'border-line', icon: 'text-muted', Icon: Info },
};

export function RunoutNotice({
  runout,
  settings,
  revision,
  onChooseSpool,
}: {
  runout: BridgeRunout;
  settings: BridgeSettings;
  revision: number;
  /** Opens the slot, where the spool is assigned; without the slots there is no button. */
  onChooseSpool?: (slot: SlotAddress) => void;
}) {
  const t = useT();
  const lang = useLanguage();
  const r = t.runoutNow;
  const view = runoutView(runout, t, lang);
  const answer = useBridgeRunoutAnswer(settings, revision);
  // The run-out whose answer is being changed: another one asks anew by itself.
  const [changing, setChanging] = useState<string | null>(null);
  const question = view.ask?.kind === 'question' || changing === runout.id ? view.question : null;
  const { box, line, icon, Icon } = TONE[view.tone];

  const send = async (empty: boolean) => {
    try {
      await answer.mutateAsync({ id: runout.id, empty });
      setChanging(null);
    } catch (err) {
      toast.error(bridgeActionErrorMessage(err, t, window.location.origin));
    }
  };
  const answerButton = (empty: boolean) => (
    <button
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
  );

  const parts = [
    view.title !== null && (
      <div key="what" role="status" className="flex min-w-0 items-start gap-2.5">
        <Icon className={cn('mt-0.5 size-4 shrink-0', icon)} aria-hidden />
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="m-0 font-medium break-words">{view.title}</p>
          {view.facts && <span className="figure text-xs text-ink-2">{view.facts}</span>}
        </div>
      </div>
    ),
    view.ask !== null &&
      (question !== null ? (
        <div key="ask" className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="m-0 font-semibold break-words">{question.title}</p>
            <span className="text-xs text-ink-2">{question.hint}</span>
          </div>
          <div role="group" aria-label={question.title} className="grid shrink-0 grid-cols-2 gap-2">
            {answerButton(false)}
            {answerButton(true)}
          </div>
        </div>
      ) : (
        <div key="ask" className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="m-0 font-semibold break-words">{view.ask.title}</p>
            <span className="text-xs text-ink-2">{view.ask.hint}</span>
          </div>
          <button
            type="button"
            className="btn btn-secondary min-h-11 shrink-0"
            onClick={() => setChanging(runout.id)}
          >
            {r.change}
          </button>
        </div>
      )),
    view.choose !== null && (
      <div key="choose" className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="m-0 font-semibold">{view.choose.title}</p>
          <span className="text-xs text-ink-2">{view.choose.hint}</span>
        </div>
        {onChooseSpool && (
          <button
            type="button"
            className="btn btn-secondary min-h-11 shrink-0"
            onClick={() => onChooseSpool(runout.slot)}
          >
            {r.chooseButton}
          </button>
        )}
      </div>
    ),
    view.other !== null && (
      <div key="other" className="flex min-w-0 items-center gap-3">
        <SpoolSwatch
          color={view.other.color}
          empty={false}
          label={view.other.title}
          className="size-8 shrink-0"
        />
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="m-0 font-semibold break-words">{view.other.title}</p>
          <span className="text-xs text-ink-2">{view.other.hint}</span>
        </div>
      </div>
    ),
    view.next !== null && (
      <p key="next" className="m-0 text-ink-2">
        {view.next}
      </p>
    ),
  ].filter(Boolean);
  if (parts.length === 0) return null;

  return (
    <section
      aria-label={r.label}
      className={cn('flex flex-col rounded-field border px-3.5 text-sm text-ink', box)}
    >
      {parts.map((part, index) => (
        <div key={index} className={cn('py-3', index > 0 && `border-t ${line}`)}>
          {part}
        </div>
      ))}
    </section>
  );
}
