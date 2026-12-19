// A button that acts when held (2 s by default; lib/hold.ts; the touch panel's plate hold is the model): a fill runs
// over it while the finger, the mouse or Space/Enter is held, letting go early runs it back and nothing happens, and
// the action fires once when it is full. Only a press that starts on the button holds; the press that completed a
// hold must lift before another can start, and a hold in progress ends when the button is disabled, its action or
// its length changes. The hint ("2 s halten", "10 s halten – Not-Aus") is on the button and in its accessible name.

import { LoaderCircle } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { cn } from '../lib/cn';
import { HOLD_IDLE, HOLD_MS, holdProgress, holdStep, type HoldEvent, type HoldState } from '../lib/hold';

const TONE = {
  primary: 'btn-primary',
  secondary: 'btn-secondary',
  danger: 'btn-danger-line',
} as const;

/** How far a finger may drift off the button before the hold ends, in px (as on the panel). */
const SLOP = 16;

const isHoldKey = (key: string) => key === ' ' || key === 'Enter';

interface HoldButtonProps {
  label: string;
  /** "2 s halten": shown on the button and part of its accessible name. */
  hint: string;
  onComplete: () => void;
  disabled?: boolean;
  /** The action runs: a spinner and `busyLabel`, no hold. */
  busy?: boolean;
  busyLabel?: string;
  tone?: keyof typeof TONE;
  className?: string;
  /** The id of the line that says why it is disabled. */
  describedBy?: string;
  /** Which action the button stands for now: a hold in progress ends when it changes. */
  actionKey?: string;
  /** How long to hold, in ms. */
  holdMs?: number;
  /** A strong red fill (the emergency stop), instead of the button's own colour. */
  urgent?: boolean;
}

export function HoldButton({
  label,
  hint,
  onComplete,
  disabled = false,
  busy = false,
  busyLabel,
  tone = 'secondary',
  className,
  describedBy,
  actionKey,
  holdMs = HOLD_MS,
  urgent = false,
}: HoldButtonProps) {
  const ref = useRef<HTMLButtonElement>(null);
  const state = useRef<HoldState>(HOLD_IDLE);
  const frame = useRef(0);
  const complete = useRef(onComplete);
  const [holding, setHolding] = useState(false);
  const enabled = !disabled && !busy;
  const enabledRef = useRef(enabled);
  const holdMsRef = useRef(holdMs);

  // Before the browser paints: no animation frame between a render and its effects may complete a hold with the
  // action, the enabled state or the hold time of the render before.
  useLayoutEffect(() => {
    complete.current = onComplete;
    enabledRef.current = enabled;
    holdMsRef.current = holdMs;
  });

  // One dispatcher for the button's life (it reads only refs), made on the first render.
  const dispatchRef = useRef<((event: HoldEvent) => void) | null>(null);
  dispatchRef.current ??= function dispatchHold(event: HoldEvent) {
    // The fill is set on the element directly, not through React: a render during a hold must not reset it.
    const show = (ratio: number) =>
      ref.current?.style.setProperty('--hold', `${Math.round(ratio * 1000) / 10}%`);
    const { state: next, fire } = holdStep(state.current, event, holdMsRef.current);
    state.current = next;
    const isHolding = next.phase === 'holding';
    setHolding(isHolding);
    if (next.phase === 'idle') show(0);
    if (isHolding && !frame.current) {
      const tick = () => {
        frame.current = 0;
        const current = state.current;
        if (current.phase !== 'holding') return;
        const now = performance.now();
        show(holdProgress(current.startMs, now, holdMsRef.current));
        dispatchHold({ type: 'tick', nowMs: now });
      };
      frame.current = requestAnimationFrame(tick);
    }
    if (!isHolding && frame.current) {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    }
    if (fire) {
      show(1);
      complete.current();
    }
  };
  const dispatch = dispatchRef.current;

  // A press ends wherever it lifts – also over another element, or when the button got disabled under it.
  useEffect(() => {
    const pointerUp = (event: globalThis.PointerEvent) =>
      dispatch({ type: 'up', source: { kind: 'pointer', id: event.pointerId } });
    const keyUp = (event: globalThis.KeyboardEvent) => {
      if (isHoldKey(event.key)) dispatch({ type: 'up', source: { kind: 'key' } });
    };
    window.addEventListener('pointerup', pointerUp, true);
    window.addEventListener('pointercancel', pointerUp, true);
    window.addEventListener('keyup', keyUp, true);
    return () => {
      window.removeEventListener('pointerup', pointerUp, true);
      window.removeEventListener('pointercancel', pointerUp, true);
      window.removeEventListener('keyup', keyUp, true);
      if (frame.current) cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [dispatch]);

  // Disabled, busy or another action: a hold in progress ends without acting.
  useEffect(() => {
    dispatch({ type: 'reset' });
  }, [dispatch, enabled, actionKey, holdMs]);

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button > 0) return;
    dispatch({
      type: 'down',
      source: { kind: 'pointer', id: event.pointerId },
      nowMs: performance.now(),
      enabled: enabledRef.current,
    });
    if (state.current.phase === 'holding') {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // No capture: the window's pointerup still ends the hold.
      }
    }
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const current = state.current;
    if (current.phase !== 'holding' || current.source.kind !== 'pointer') return;
    if (current.source.id !== event.pointerId) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const inside =
      event.clientX >= rect.left - SLOP &&
      event.clientX <= rect.right + SLOP &&
      event.clientY >= rect.top - SLOP &&
      event.clientY <= rect.bottom + SLOP;
    if (!inside) dispatch({ type: 'up', source: current.source });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!isHoldKey(event.key)) return;
    // No click on Enter or Space: only the hold acts.
    event.preventDefault();
    if (event.repeat) return;
    dispatch({
      type: 'down',
      source: { kind: 'key' },
      nowMs: performance.now(),
      enabled: enabledRef.current,
    });
  };

  return (
    <button
      ref={ref}
      type="button"
      className={cn(
        'btn relative min-h-11 touch-none overflow-hidden select-none [-webkit-touch-callout:none]',
        TONE[tone],
        className,
      )}
      disabled={!enabled}
      aria-label={busy ? busyLabel : `${label}, ${hint}`}
      aria-describedby={describedBy}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onLostPointerCapture={(event) =>
        dispatch({ type: 'up', source: { kind: 'pointer', id: event.pointerId } })
      }
      onKeyDown={onKeyDown}
      onKeyUp={(event) => isHoldKey(event.key) && event.preventDefault()}
      onBlur={() => dispatch({ type: 'up', source: { kind: 'key' } })}
      onContextMenu={(event) => event.preventDefault()}
    >
      <span
        aria-hidden
        className={cn(
          'pointer-events-none absolute inset-y-0 left-0 w-[var(--hold,0%)]',
          urgent ? 'bg-bad/45' : 'bg-current/20',
          !holding && 'transition-[width] duration-200 ease-out',
        )}
      />
      <span className="relative flex items-center gap-2">
        {busy && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
        <span>{busy ? (busyLabel ?? label) : label}</span>
        {!busy && <span className="text-xs font-normal opacity-75">{hint}</span>}
      </span>
    </button>
  );
}
