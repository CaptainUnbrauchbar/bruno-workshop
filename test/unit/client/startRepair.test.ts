import { describe, expect, it, vi } from 'vitest';
import { isChunkLoadError, runStartRepair } from '../../../src/client/lib/startRepair';
import { REPAIR_HOOK } from '../../../src/client/startWatchdog';

describe('a lazy chunk that did not load', () => {
  it('is told apart by the messages of the browsers and of Vite', () => {
    for (const message of [
      'Failed to fetch dynamically imported module: https://app.example.net/assets/PrinterPage-x.js',
      'error loading dynamically imported module: https://app.example.net/assets/PrinterPage-x.js',
      'Importing a module script failed.',
      'Unable to preload CSS for /assets/PrinterPage-x.css',
    ]) {
      expect(isChunkLoadError(new TypeError(message))).toBe(true);
    }
    expect(isChunkLoadError(Object.assign(new Error('x'), { name: 'ChunkLoadError' }))).toBe(true);
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError('Failed to fetch dynamically imported module')).toBe(false);
  });

  it('asks the watchdog’s hook; without one (the dev server) nothing happens', () => {
    const hook = vi.fn(() => true);
    expect(runStartRepair({ [REPAIR_HOOK]: hook })).toBe(true);
    expect(runStartRepair({ [REPAIR_HOOK]: () => false })).toBe(false);
    expect(runStartRepair({})).toBe(false);
  });
});
