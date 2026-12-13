import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const fromRoot = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// Windows: Mit kleinem Laufwerksbuchstaben im Arbeitsverzeichnis (c:\…, so starten manche Editoren und Agenten-Shells)
// laufen die Test-Worker unter c:\…, die Testdateien laden Vitest aber unter C:\… – zwei Instanzen, und jede Datei
// im Projekt `unit` scheitert mit „Cannot read properties of undefined (reading 'config')“. Lieber gleich klar abbrechen.
const cwd = process.cwd();
if (/^[a-z]:\\/.test(cwd)) {
  const fixed = (cwd[0]!.toUpperCase() + cwd.slice(1)).replaceAll('\\', '/');
  throw new Error(
    `Vitest unter Windows mit großem Laufwerksbuchstaben starten, sonst lädt es sich doppelt: cd "${fixed}"`,
  );
}

// Wie __APP_CONFIG__ aus vite.config.ts, aber fest: Tests laufen mit dem öffentlichen Standard Englisch und ohne
// eigene Namen (app.config.local.json gilt hier nicht).
const define = { __APP_CONFIG__: JSON.stringify({ language: 'en' }) };

export default defineConfig({
  test: {
    projects: [
      {
        // Reine Logik aus src/shared/ – schnell in Node.
        define,
        test: {
          name: 'unit',
          include: ['test/unit/**/*.test.ts'],
          environment: 'node',
          setupFiles: ['test/unit/setup.ts'],
        },
      },
      {
        // API-Integrationstests im Workers-Runtime (workerd) mit lokaler D1/R2.
        define,
        plugins: [
          cloudflareTest(async () => ({
            wrangler: { configPath: fromRoot('./wrangler.jsonc') },
            remoteBindings: false,
            miniflare: {
              bindings: {
                // Unabhängig von der lokalen .dev.vars. Auth-Tests rufen die App mit eigenem Env auf.
                AUTH_DISABLED: 'true',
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
