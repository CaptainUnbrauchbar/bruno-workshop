// The live progress of a request on its page, for its owner and for admins (AP-47): the state, and – only while
// the snapshot is fresh – the figures of the print. What stands there in which state is decided in
// lib/requestProgress.ts; the card never shows a figure that is not a fact any more.

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useT } from '../i18n';
import { cn } from '../lib/cn';
import { formatClock, formatMinutes, formatNumber } from '../lib/format';
import { barTone, isRunningPhase, type BarTone, type ProgressView } from '../lib/requestProgress';
import { Swatch } from './FilamentSelector';

const LIGHT: Record<BarTone, string> = {
  run: 'led-printing',
  warn: 'text-warn',
  ok: 'led-done',
  bad: 'led-rejected',
  quiet: 'led-picked_up',
};
const BAR: Record<BarTone, string> = {
  run: '',
  warn: 'layer-bar-warn',
  ok: 'layer-bar-ok',
  bad: 'layer-bar-bad',
  quiet: 'layer-bar-quiet',
};

/** A figure stays on one line (“1 h 20 min”); `wrap`: on the phone it may break between its words (“approx.” above
 * the time), so that three figures fit side by side at 360 px. */
function Fact({ label, wrap = false, children }: { label: string; wrap?: boolean; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="lbl">{label}</dt>
      <dd
        className={cn(
          'figure m-0 text-base font-medium',
          wrap ? 'sm:whitespace-nowrap' : 'whitespace-nowrap',
        )}
      >
        {children}
      </dd>
    </div>
  );
}

/**
 * While `active`, the element never gets lower than it has been: a card that changes its state (no figures, figures,
 * figures and a hint) keeps the height of its tallest state, so the page below it stays where it is.
 */
function useReservedHeight<T extends HTMLElement>(active: boolean) {
  const ref = useRef<T>(null);
  const [minHeight, setMinHeight] = useState(0);
  useLayoutEffect(() => {
    if (!active) {
      if (minHeight !== 0) setMinHeight(0);
      return;
    }
    const height = ref.current?.offsetHeight ?? 0;
    if (height > minHeight) setMinHeight(height);
  });
  return { ref, style: active && minHeight > 0 ? { minHeight } : undefined };
}

interface RequestProgressCardProps {
  view: ProgressView;
  /** The request prints: the card keeps the height of its tallest state until it stops. */
  reserve?: boolean;
  /** The colour of the filament printing now (from the camera's status), shown as a spool beside the state. */
  filamentHex?: string | null;
  /** The section's title; `Print` by default (the camera page calls it the printer). */
  title?: string;
}

export function RequestProgressCard({
  view,
  reserve = false,
  filamentHex = null,
  title,
}: RequestProgressCardProps) {
  const t = useT();
  const reserved = useReservedHeight<HTMLDivElement>(reserve);
  const p = t.requestProgress;
  const heading = title ?? p.title;
  const tone = barTone(view.phase);
  const running = isRunningPhase(view.phase);
  const reported = formatClock(view.reportedAt);
  const unknown = <span className="muted font-sans">{p.unknown}</span>;
  const dash = <span className="muted">{p.dash}</span>;

  const facts = [
    view.plate !== null ? p.plate(formatNumber(view.plate)) : null,
    view.platesDone > 0 ? p.platesDone(view.platesDone) : null,
    running ? p.asOf(reported) : null,
  ].filter((fact): fact is string => fact !== null);

  const hint =
    view.phase === 'printing' ? null : view.phase === 'stale' ? p.hint.stale(reported) : p.hint[view.phase];
  // The bar stands at the figure; without one it is empty, except for a plate that is finished.
  const fill = view.percent ?? (view.phase === 'finished' ? 100 : 0);

  return (
    <section className="space-y-2" aria-label={heading}>
      <h2 className="section-title">{heading}</h2>
      <div ref={reserved.ref} style={reserved.style} className="card flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <span className={cn('led', LIGHT[tone], view.phase === 'printing' && 'led-live')} role="status">
            {p.state[view.phase]}
          </span>
          <span className="flex items-center gap-3">
            {filamentHex && (
              <span className="muted inline-flex items-center gap-1.5 text-xs" title={filamentHex}>
                <Swatch hex={filamentHex} className="size-4" />
                {p.filament}
                <span className="sr-only">{filamentHex}</span>
              </span>
            )}
            {facts.length > 0 && <span className="figure muted text-xs">{facts.join(' · ')}</span>}
          </span>
        </div>

        {view.percent !== null && (
          <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
            <span
              className={cn(
                'figure text-[42px] leading-none font-bold',
                view.phase === 'printing' ? 'text-accent-ink' : 'text-ink',
              )}
              role="img"
              aria-label={`${p.progress}: ${p.percent(formatNumber(view.percent))}`}
            >
              {formatNumber(view.percent)}
              <span className="text-[0.5em]">%</span>
            </span>
            {/* On the phone the columns take their figures' width and share the rest between them. */}
            <dl className="m-0 grid w-full grid-cols-[auto_auto_auto] justify-between gap-x-3 gap-y-1 sm:w-auto sm:justify-start sm:gap-x-8">
              <Fact label={p.remaining}>
                {view.phase === 'paused'
                  ? dash
                  : view.remainingMinutes === null
                    ? unknown
                    : formatMinutes(view.remainingMinutes)}
              </Fact>
              <Fact label={p.finishAt} wrap>
                {view.phase === 'paused'
                  ? dash
                  : view.expectedEndAt === null
                    ? unknown
                    : p.approx(formatClock(view.expectedEndAt))}
              </Fact>
              <Fact label={p.layer}>
                {view.layer === null
                  ? unknown
                  : p.layers(
                      formatNumber(view.layer.current),
                      view.layer.total === null ? null : formatNumber(view.layer.total),
                    )}
              </Fact>
            </dl>
          </div>
        )}

        <div
          className={cn('layer-bar h-2', BAR[tone])}
          style={{ '--p': `${fill}%` } as CSSProperties}
          role="progressbar"
          aria-label={p.progress}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={view.percent ?? undefined}
          aria-valuetext={view.percent === null ? p.state[view.phase] : undefined}
        >
          <i />
        </div>

        {hint && <p className="muted text-sm">{hint}</p>}
      </div>
    </section>
  );
}
