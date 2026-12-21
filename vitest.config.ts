import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const fromRoot = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// Tests run with fixed settings (the defaults of the repo), independent of app.config.local.json.
const define = {
  __APP_CONFIG__: JSON.stringify({
    language: 'en',
    appName: null,
    shortName: null,
    queueTitle: null,
    inventoryTitle: null,
    adminName: null,
    loginTitle: null,
    loginTagline: null,
    loginFooter: null,
  }),
};

export default defineConfig({
  test: {
    projects: [
      {
        // Pure logic from src/shared/ and DOM-free client logic – fast in Node.
        define,
        test: { name: 'unit', include: ['test/unit/**/*.test.ts'], environment: 'node' },
      },
      {
        // Components of the client rendered into a DOM (happy-dom) and driven through their roles and texts:
        // the printer view's controls, plug, camera and upload sheet, the import's printer records, push after a
        // repair, the routes' error page and the 3D preview's boundary (test/component/).
        define,
        test: {
          name: 'component',
          include: ['test/component/**/*.test.tsx'],
          environment: 'happy-dom',
          setupFiles: ['test/component/setup.ts'],
        },
      },
      {
        // API integration tests in the Workers runtime (workerd) with a local D1 and R2.
        define,
        plugins: [
          cloudflareTest(async () => ({
            wrangler: { configPath: fromRoot('./wrangler.jsonc') },
            remoteBindings: false,
            miniflare: {
              bindings: {
                // Independent of a local .dev.vars: labels use the address of the app unless a test sets it.
                PUBLIC_BASE_URL: '',
                // The camera's Realtime app (test/api/camera.test.ts stubs every call to it).
                REALTIME_SFU_APP_ID: 'test-app',
                REALTIME_SFU_APP_SECRET: 'test-secret',
                TEST_MIGRATIONS: await readD1Migrations(fromRoot('./migrations')),
                TEST_SEED: await readD1Migrations(fromRoot('./db')),
                // The reference for the schema test (test/api/inventory/schema.test.ts): the nine migrations of
                // the former inventory app (≤ 1.0.0), never applied to a real database from here.
                TEST_INVENTORY_MIGRATIONS: await readD1Migrations(
                  fromRoot('./test/fixtures/inventory-migrations'),
                ),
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
