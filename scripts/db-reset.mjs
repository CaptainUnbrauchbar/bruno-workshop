// Deletes the local D1 and the local files (R2), applies the migrations and loads the sample data.
// Cross-platform (Windows/macOS/Linux): calls wrangler directly through Node, without a shell.
// Careful: the dev server (`npm run dev`) should not be running, because it keeps the database file open.

import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const d1State = join(root, '.wrangler', 'state', 'v3', 'd1');
// The sample data has no files; old local uploads would be orphaned afterwards (both buckets: FILES and IMAGES).
const r2State = join(root, '.wrangler', 'state', 'v3', 'r2');
const require = createRequire(import.meta.url);
const wranglerBin = join(dirname(require.resolve('wrangler/package.json')), 'bin', 'wrangler.js');

/** @param {string[]} args */
function wrangler(args) {
  console.log(`\n> wrangler ${args.join(' ')}`);
  const result = spawnSync(process.execPath, [wranglerBin, ...args], {
    cwd: root,
    stdio: 'inherit',
    // Otherwise Wrangler asks interactively during "migrations apply".
    env: { ...process.env, CI: 'true', WRANGLER_HIDE_BANNER: 'true' },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    console.error(`\nwrangler failed with code ${result.status}.`);
    process.exit(result.status ?? 1);
  }
}

if (existsSync(d1State)) {
  try {
    rmSync(d1State, { recursive: true, force: true });
    console.log(`Local D1 deleted: ${d1State}`);
  } catch (err) {
    console.error('Could not delete the local D1. Is `npm run dev` still running? Stop it and try again.');
    console.error(err);
    process.exit(1);
  }
} else {
  console.log('No local D1 yet – creating it.');
}
if (existsSync(r2State)) {
  rmSync(r2State, { recursive: true, force: true });
  console.log(`Local files (R2) deleted: ${r2State}`);
}

wrangler(['d1', 'migrations', 'apply', 'printqueue', '--local']);
wrangler(['d1', 'execute', 'printqueue', '--local', '--file=db/seed.sql']);
wrangler([
  'd1',
  'execute',
  'printqueue',
  '--local',
  '--command',
  'SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM jobs) AS jobs, (SELECT count(*) FROM items) AS items',
]);
console.log(
  '\nDone: the local DB was created anew. Sign in e.g. as “Admin” with PIN 1234 (see db/seed.sql).',
);
