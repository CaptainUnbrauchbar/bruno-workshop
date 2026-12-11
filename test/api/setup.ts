// Vor jedem Test: DB leeren, Migrationen anwenden, Seed laden. Jeder Test startet mit den 8 Beispielteilen.
import { applyD1Migrations, reset } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach } from 'vitest';

beforeEach(async () => {
  await reset();
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  const statements = env.TEST_SEED.flatMap((m) => m.queries).map((sql) => env.DB.prepare(sql));
  await env.DB.batch(statements);
});
