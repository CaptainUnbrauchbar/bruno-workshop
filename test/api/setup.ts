// Vor jedem Test: DB leeren, Migrationen anwenden, Seed laden. Jeder Test startet mit 4 Nutzern, 8 Aufträgen und dem
// Inventar aus dem Seed (3 Lagerorte, 8 Teile, 10 Kategorien).
import { afterEach, beforeEach, vi } from 'vitest';
import { clearInventoryCache } from '../../src/worker/services/inventory/remote';
import { resetDatabase } from './helpers';

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  clearInventoryCache();
  await resetDatabase();
});
