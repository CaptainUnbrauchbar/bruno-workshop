// The header of the slicing view over its 3D picture: the way back, the two steps (set up, check), the title, the
// request's facts and the printer's state in one line.

import { Check } from 'lucide-react';
import { forwardRef } from 'react';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';
import type { PrinterReadiness } from '../../lib/slicing';

export type SlicingStep = 'setup' | 'check';

interface SlicingHeaderProps {
  step: SlicingStep;
  backLabel: string;
  onBack: () => void;
  facts: string[];
  filename: string;
  printer: PrinterReadiness | null;
  /** "AMS current" or "AMS as of 14:02"; `null`: nothing to say. */
  ams: string | null;
  /** The view's title; "Print now" unless given (a person slicing their own request: "Slice"). */
  title?: string;
}

const PRINTER_LED: Record<PrinterReadiness, string> = {
  ready: 'led-done',
  busy: 'led-printing',
  off: 'led-picked_up',
  offline: 'led-rejected',
};

export const SlicingHeader = forwardRef<HTMLElement, SlicingHeaderProps>(function SlicingHeader(
  { step, backLabel, onBack, facts, filename, printer, ams, title },
  ref,
) {
  const t = useT();
  const s = t.slicing;
  const stepDot = (n: number, mine: SlicingStep, label: string) => {
    const current = step === mine;
    const done = step === 'check' && mine === 'setup';
    return (
      <li className="flex items-center gap-2" aria-current={current ? 'step' : undefined}>
        <span
          className={cn(
            'figure flex size-6 items-center justify-center rounded-full text-xs font-semibold',
            current || done ? 'bg-accent text-white' : 'bg-raised text-muted',
          )}
          aria-hidden
        >
          {done ? <Check className="size-3.5" strokeWidth={3} /> : n}
        </span>
        <span className={cn('text-sm', current ? 'font-semibold text-ink' : 'text-muted')}>
          {label}
          {done && <span className="sr-only"> ({s.steps.done})</span>}
        </span>
      </li>
    );
  };
  const printerText =
    printer === null
      ? null
      : {
          ready: [s.printer.ready, s.printer.readyText],
          busy: [s.printer.busy, s.printer.busyText],
          off: [s.printer.off, s.printer.offText],
          offline: [s.printer.offline, s.printer.offlineText],
        }[printer];
  return (
    <header
      ref={ref}
      className="pointer-events-none relative z-10 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] lg:px-6"
    >
      <div className="flex min-h-11 items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="btn btn-ghost pointer-events-auto -ml-3 px-3 text-base font-semibold text-ink"
        >
          ← {backLabel}
        </button>
        <ol aria-label={s.steps.label} className="flex items-center gap-2">
          {stepDot(1, 'setup', s.steps.setup)}
          <li aria-hidden className="h-px w-4 bg-line-strong" />
          {stepDot(2, 'check', s.steps.check)}
        </ol>
      </div>
      <h1 className="mt-2 text-[1.375rem] leading-tight font-semibold tracking-[-0.01em] lg:text-2xl">
        {title ?? s.title}
      </h1>
      <p className="muted mt-1 truncate text-[13px]">
        {[...facts, ''].join(' · ')}
        <span className="figure">{filename}</span>
      </p>
      {printerText && (
        <p className="mt-1 flex min-h-5 items-center gap-2 text-[13px] text-ink-2">
          <span className={cn('led', printer && PRINTER_LED[printer])}>{printerText[0]}</span>
          <span className="truncate">{[printerText[1], ams].filter(Boolean).join(' · ')}</span>
        </p>
      )}
    </header>
  );
});
