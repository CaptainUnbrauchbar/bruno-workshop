import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const fromRoot = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  test: {
    projects: [
      {
        // Reine Logik aus src/shared/ und DOM-freie Client-Logik – schnell in Node.
        test: { name: 'unit', include: ['test/unit/**/*.test.ts'], environment: 'node' },
      },
      {
        // API-Integrationstests im Workers-Runtime (workerd) mit lokaler D1/R2.
        plugins: [
          cloudflareTest(async () => ({
            wrangler: { configPath: fromRoot('./wrangler.jsonc') },
            remoteBindings: false,
            miniflare: {
              bindings: {
                // Unabhängig von einer lokalen .dev.vars: Inventar nur, wo ein Test es selbst einschaltet.
                INVENTORY_URL: '',
                INVENTORY_API_TOKEN: '',
                TEST_MIGRATIONS: await readD1Migrations(fromRoot('./migrations')),
                TEST_SEED: await readD1Migrations(fromRoot('./db')),
              },
            },
          })),
        ],
        test: {
          name: 'api',
          include: ['test/api/**/*.test.ts'],
          setupFiles: ['test/api/setup.ts'],
        },
      },
    ],
  },
});
