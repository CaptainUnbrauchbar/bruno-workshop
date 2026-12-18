// The bridge's clock (`X-Bridge-Time`): how far it is off the app's, what is not believed, and that this is said
// once.
import { afterEach, describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-18T14:03:00Z');
const header = (offsetSeconds: number) => new Date(NOW.getTime() - offsetSeconds * 1000).toISOString();

async function fresh() {
  vi.resetModules();
  return import('../../src/worker/services/bridge/common');
}

afterEach(() => vi.restoreAllMocks());

describe('bridgeClockOffset', () => {
  it('is what to add to a time of the bridge: positive for a clock that is behind', async () => {
    const { bridgeClockOffset, BRIDGE_TIME_HEADER } = await fresh();
    expect(BRIDGE_TIME_HEADER).toBe('X-Bridge-Time');
    expect(bridgeClockOffset(header(180), NOW)).toBe(180_000);
    expect(bridgeClockOffset(header(-180), NOW)).toBe(-180_000);
    expect(bridgeClockOffset(header(0), NOW)).toBe(0);
    // To the second or with fractions, with spaces around it.
    expect(bridgeClockOffset('2026-12-18T14:00:00Z', NOW)).toBe(180_000);
    expect(bridgeClockOffset(' 2026-12-18T14:00:00.250Z ', NOW)).toBe(179_750);
  });

  it('no header, or one that is no timestamp: 0', async () => {
    const { bridgeClockOffset } = await fresh();
    for (const value of [
      undefined,
      '',
      'yesterday',
      '14:03',
      '2026-12-18',
      '2026-12-18T14:03:00+01:00',
      '1766066580',
    ]) {
      expect(bridgeClockOffset(value, NOW), String(value)).toBe(0);
    }
  });

  it('more than 24 hours off is not believed, and logged once', async () => {
    const { bridgeClockOffset, MAX_CLOCK_OFFSET_MS } = await fresh();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(MAX_CLOCK_OFFSET_MS).toBe(86_400_000);
    // The bound itself still counts.
    expect(bridgeClockOffset(header(86_400), NOW)).toBe(86_400_000);
    expect(bridgeClockOffset(header(-86_400), NOW)).toBe(-86_400_000);
    expect(warn).not.toHaveBeenCalled();

    expect(bridgeClockOffset(header(86_401), NOW)).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('X-Bridge-Time');
    // Again, and the other way round: ignored the same, said no second time.
    expect(bridgeClockOffset(header(-90_000), NOW)).toBe(0);
    expect(bridgeClockOffset(header(500_000), NOW)).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    // A clock that is right again is believed again.
    expect(bridgeClockOffset(header(60), NOW)).toBe(60_000);
  });
});
