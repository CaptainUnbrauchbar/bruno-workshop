import { describe, expect, it } from 'vitest';
import {
  HOLD_IDLE,
  HOLD_MS,
  holdProgress,
  holdStep,
  type HoldEvent,
  type HoldState,
} from '../../../src/client/lib/hold';

const finger = (id = 1) => ({ kind: 'pointer' as const, id });
const key = { kind: 'key' as const };

/** Runs the events from idle; returns the last state and how often the action fired. */
function run(events: HoldEvent[], start: HoldState = HOLD_IDLE) {
  let state = start;
  let fired = 0;
  for (const event of events) {
    const next = holdStep(state, event);
    state = next.state;
    if (next.fire) fired++;
  }
  return { state, fired };
}

describe('holdProgress', () => {
  it('runs from 0 to 1 over the hold and stays within', () => {
    expect(holdProgress(1000, 1000)).toBe(0);
    expect(holdProgress(1000, 1000 + HOLD_MS / 2)).toBe(0.5);
    expect(holdProgress(1000, 1000 + HOLD_MS * 2)).toBe(1);
    expect(holdProgress(1000, 500)).toBe(0);
    expect(holdProgress(Number.NaN, 1000)).toBe(0);
  });
});

describe('holdStep', () => {
  it('fires once after 2 s of holding, not before', () => {
    const down: HoldEvent = { type: 'down', source: finger(), nowMs: 0, enabled: true };
    expect(run([down, { type: 'tick', nowMs: HOLD_MS - 1 }]).fired).toBe(0);
    const done = run([down, { type: 'tick', nowMs: HOLD_MS }, { type: 'tick', nowMs: HOLD_MS + 500 }]);
    expect(done.fired).toBe(1);
    expect(done.state.phase).toBe('done');
  });

  it('cancels when let go early, and a new press starts from zero', () => {
    const result = run([
      { type: 'down', source: finger(), nowMs: 0, enabled: true },
      { type: 'tick', nowMs: 1500 },
      { type: 'up', source: finger() },
      { type: 'tick', nowMs: 2500 },
      { type: 'down', source: finger(), nowMs: 3000, enabled: true },
      { type: 'tick', nowMs: 4500 },
    ]);
    expect(result.fired).toBe(0);
    expect(result.state).toEqual({ phase: 'holding', source: finger(), startMs: 3000 });
  });

  it('takes no press while disabled', () => {
    expect(
      run([
        { type: 'down', source: finger(), nowMs: 0, enabled: false },
        { type: 'tick', nowMs: 5000 },
      ]),
    ).toEqual({
      state: HOLD_IDLE,
      fired: 0,
    });
  });

  it('ignores the lift of another finger and a second press while one holds', () => {
    const result = run([
      { type: 'down', source: finger(1), nowMs: 0, enabled: true },
      { type: 'down', source: finger(2), nowMs: 500, enabled: true },
      { type: 'up', source: finger(2) },
      { type: 'tick', nowMs: HOLD_MS },
    ]);
    expect(result.fired).toBe(1);
  });

  it('ends a hold without acting when the button changes under it', () => {
    const result = run([
      { type: 'down', source: finger(), nowMs: 0, enabled: true },
      { type: 'reset' },
      { type: 'tick', nowMs: HOLD_MS },
    ]);
    expect(result).toEqual({ state: HOLD_IDLE, fired: 0 });
  });

  it('keeps the completing press from starting a hold on what the button became (tap guard)', () => {
    const completed = run([
      { type: 'down', source: finger(), nowMs: 0, enabled: true },
      { type: 'tick', nowMs: HOLD_MS },
      // The action ran: "Switch on" became "Switch off" under the same finger.
      { type: 'reset' },
      { type: 'down', source: finger(2), nowMs: HOLD_MS + 10, enabled: true },
      { type: 'tick', nowMs: HOLD_MS * 3 },
    ]);
    expect(completed.fired).toBe(1);
    expect(completed.state).toEqual({ phase: 'done', source: finger() });
    // Only after the lift does a fresh press hold again.
    const lifted = run(
      [
        { type: 'up', source: finger() },
        { type: 'down', source: finger(), nowMs: 0, enabled: true },
      ],
      completed.state,
    );
    expect(lifted.state.phase).toBe('holding');
  });

  it('holds as long as it is told: the emergency stop takes 10 s', () => {
    const down: HoldEvent = { type: 'down', source: finger(), nowMs: 0, enabled: true };
    let state = holdStep(HOLD_IDLE, down, 10_000).state;
    let step = holdStep(state, { type: 'tick', nowMs: 9_999 }, 10_000);
    expect(step.fire).toBe(false);
    state = step.state;
    step = holdStep(state, { type: 'tick', nowMs: 10_000 }, 10_000);
    expect(step.fire).toBe(true);
    expect(holdProgress(0, 5_000, 10_000)).toBe(0.5);
  });

  it('holds with Space or Enter as with a finger', () => {
    const result = run([
      { type: 'down', source: key, nowMs: 0, enabled: true },
      { type: 'tick', nowMs: HOLD_MS - 100 },
      { type: 'up', source: key },
      { type: 'down', source: key, nowMs: 3000, enabled: true },
      { type: 'tick', nowMs: 3000 + HOLD_MS },
    ]);
    expect(result.fired).toBe(1);
  });
});
