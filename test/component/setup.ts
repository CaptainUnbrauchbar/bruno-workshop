// Every component test starts from the same ground: nothing left mounted, an empty storage, the English catalog.
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import { i18n } from '../../src/client/i18n';
import { EN } from '../unit/client/messages';

// React reports state changes outside `act` unless told that this is a test environment (RTL sets it for its own
// calls; the timers and promises of the components fire outside them).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  i18n.use('en', EN);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.localStorage.clear();
});
