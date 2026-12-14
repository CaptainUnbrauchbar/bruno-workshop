import { describe, expect, it } from 'vitest';
import {
  SWIPE_EDGE,
  SWIPE_MAX_MS,
  SWIPE_MIN_DISTANCE,
  neighbourTab,
  startsAtEdge,
  swipeStep,
} from '../../../src/client/lib/swipe';

describe('swipe between tabs', () => {
  it('a swipe to the left goes to the next tab, to the right to the previous one', () => {
    expect(swipeStep({ dx: -120, dy: 10, ms: 200 })).toBe(1);
    expect(swipeStep({ dx: 120, dy: -10, ms: 200 })).toBe(-1);
  });

  it('short movements are taps or small corrections, not swipes', () => {
    expect(swipeStep({ dx: -(SWIPE_MIN_DISTANCE - 1), dy: 0, ms: 100 })).toBe(0);
    expect(swipeStep({ dx: -SWIPE_MIN_DISTANCE, dy: 0, ms: 100 })).toBe(1);
  });

  it('a mostly vertical movement is scrolling', () => {
    expect(swipeStep({ dx: -100, dy: 80, ms: 200 })).toBe(0);
    expect(swipeStep({ dx: -100, dy: 50, ms: 200 })).toBe(1);
    expect(swipeStep({ dx: 0, dy: 300, ms: 200 })).toBe(0);
  });

  it('a slow movement is a drag, not a swipe', () => {
    expect(swipeStep({ dx: -200, dy: 0, ms: SWIPE_MAX_MS + 1 })).toBe(0);
    expect(swipeStep({ dx: -200, dy: 0, ms: SWIPE_MAX_MS })).toBe(1);
  });

  it('touches at the screen edges are left to the system back gesture', () => {
    expect(startsAtEdge(SWIPE_EDGE - 1, 400)).toBe(true);
    expect(startsAtEdge(400 - SWIPE_EDGE + 1, 400)).toBe(true);
    expect(startsAtEdge(200, 400)).toBe(false);
  });

  it('goes to the neighbour, not past the first or last tab', () => {
    const tabs = ['/inventory', '/locations', '/scan', '/categories', '/print-labels'];
    expect(neighbourTab(tabs, 0, 1)).toBe('/locations');
    expect(neighbourTab(tabs, 1, -1)).toBe('/inventory');
    expect(neighbourTab(tabs, 0, -1)).toBeNull();
    expect(neighbourTab(tabs, 4, 1)).toBeNull();
    expect(neighbourTab(tabs, -1, 1)).toBeNull();
    expect(neighbourTab(tabs, 2, 0)).toBeNull();
  });
});
