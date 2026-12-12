// Vor jedem Test: DB leeren, Migrationen anwenden, Seed laden. Jeder Test startet mit 4 Nutzern und 8 Aufträgen.
import { applyD1Migrations, reset } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, vi } from 'vitest';
import { clearInventoryCache } from '../../src/worker/services/inventory';

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  clearInventoryCache();
  await reset();
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  const statements = env.TEST_SEED.flatMap((m) => m.queries).map((sql) => env.DB.prepare(sql));
  await env.DB.batch(statements);
});
