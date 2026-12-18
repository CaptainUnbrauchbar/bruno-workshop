import { describe, expect, it } from 'vitest';
import { withSwitch, withSwitchFrom } from '../../../src/client/lib/pushSwitches';
import type { PushPreference } from '../../../src/shared/schemas';

const list = (paused: boolean, hms: boolean): PushPreference[] => [
  { event: 'print_paused', enabled: paused, default: true },
  { event: 'hms_error', enabled: hms, default: true },
];

describe('two quick taps on different switches', () => {
  it('the first answer does not put the second switch back', () => {
    // Both on; a tap turns "paused" off, a second tap "hms" off before the first answer comes.
    let cache = withSwitch(list(true, true), 'print_paused', false);
    cache = withSwitch(cache, 'hms_error', false);
    expect(cache).toEqual(list(false, false));
    // The first answer: the server had stored only the first change.
    cache = withSwitchFrom(cache, list(false, true), 'print_paused');
    expect(cache).toEqual(list(false, false));
    // The second answer: both stored.
    cache = withSwitchFrom(cache, list(false, false), 'hms_error');
    expect(cache).toEqual(list(false, false));
  });

  it('a refused change goes back for its own switch only', () => {
    const before = list(true, true);
    let cache = withSwitch(before, 'print_paused', false);
    cache = withSwitch(cache, 'hms_error', false);
    cache = withSwitchFrom(cache, before, 'print_paused');
    expect(cache).toEqual(list(true, false));
  });

  it('without a list there is nothing to change', () => {
    expect(withSwitch(undefined, 'hms_error', true)).toBeUndefined();
    expect(withSwitchFrom(undefined, list(true, true), 'hms_error')).toBeUndefined();
  });
});
