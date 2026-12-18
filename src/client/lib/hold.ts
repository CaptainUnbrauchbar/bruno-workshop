// Hold to act (the owner's rule for the plug, 2026-12-18; the touch panel's plate hold is the model): a fill runs for
// `HOLD_MS` while a finger, the mouse or Space/Enter is held on the button; letting go early cancels, and the action
// fires once when the fill is full. Only a press that starts on the button holds: a finger already down when the
// button appears or changes never completes it, and the press that completed a hold must lift before another can
// start (`done` lasts until it lifts). DOM-free; components/HoldButton.tsx drives it with animation frames.

/** How long a hold lasts. */
export const HOLD_MS = 2_000;

/** Who holds: a pointer by its id, or the keyboard. */
export type HoldSource = { kind: 'pointer'; id: number } | { kind: 'key' };

export type HoldState =
  | { phase: 'idle' }
  | { phase: 'holding'; source: HoldSource; startMs: number }
  /** Completed; the press that did it is still down. */
  | { phase: 'done'; source: HoldSource };

export const HOLD_IDLE: HoldState = { phase: 'idle' };

export type HoldEvent =
  /** A press started on the button (`enabled`: the button takes it now). */
  | { type: 'down'; source: HoldSource; nowMs: number; enabled: boolean }
  /** A press ended (lifted, cancelled, moved off the button, the key let go). */
  | { type: 'up'; source: HoldSource }
  /** A frame: completes the hold once `HOLD_MS` passed. */
  | { type: 'tick'; nowMs: number }
  /** The button changed under the press (disabled, another action): a hold in progress ends without acting. */
  | { type: 'reset' };

const same = (a: HoldSource, b: HoldSource) =>
  a.kind === b.kind && (a.kind === 'key' || (b.kind === 'pointer' && a.id === b.id));

/** How far a hold is, 0 to 1. */
export function holdProgress(startMs: number, nowMs: number, holdMs = HOLD_MS): number {
  if (!Number.isFinite(startMs) || !Number.isFinite(nowMs) || !(holdMs > 0)) return 0;
  return Math.max(0, Math.min(1, (nowMs - startMs) / holdMs));
}

/** The next state; `fire` is true exactly once per completed hold. */
export function holdStep(
  state: HoldState,
  event: HoldEvent,
  holdMs = HOLD_MS,
): { state: HoldState; fire: boolean } {
  switch (event.type) {
    case 'down':
      if (state.phase !== 'idle' || !event.enabled) return { state, fire: false };
      return { state: { phase: 'holding', source: event.source, startMs: event.nowMs }, fire: false };
    case 'up':
      if (state.phase !== 'idle' && same(state.source, event.source))
        return { state: HOLD_IDLE, fire: false };
      return { state, fire: false };
    case 'tick':
      if (state.phase === 'holding' && holdProgress(state.startMs, event.nowMs, holdMs) >= 1) {
        return { state: { phase: 'done', source: state.source }, fire: true };
      }
      return { state, fire: false };
    case 'reset':
      // A completed press stays `done` until it lifts: it must not start a hold on what the button became.
      return { state: state.phase === 'holding' ? HOLD_IDLE : state, fire: false };
  }
}
