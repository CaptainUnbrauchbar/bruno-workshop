// Before every test: empty the database, apply the migrations, load the seed. Every test starts with 4 users, 8 jobs
// and the inventory of the seed (3 locations, 8 items, 10 categories).
import { afterEach, beforeEach, vi } from 'vitest';
import { resetDatabase } from './helpers';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

beforeEach(async () => {
  await resetDatabase();
});
