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
// Die Beispieldaten haben keine Dateien; alte lokale Uploads wären danach verwaist. (Both buckets: FILES and IMAGES.)
const r2State = join(root, '.wrangler', 'state', 'v3', 'r2');
const require = createRequire(import.meta.url);
const wranglerBin = join(dirname(require.resolve('wrangler/package.json')), 'bin', 'wrangler.js');

/** @param {string[]} args */
function wrangler(args) {
  console.log(`\n> wrangler ${args.join(' ')}`);
  const result = spawnSync(process.execPath, [wranglerBin, ...args], {
    cwd: root,
    stdio: 'inherit',
    // Wrangler fragt bei "migrations apply" sonst interaktiv nach.
    env: { ...process.env, CI: 'true', WRANGLER_HIDE_BANNER: 'true' },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    console.error(`\nwrangler ist mit Code ${result.status} fehlgeschlagen.`);
    process.exit(result.status ?? 1);
  }
}

if (existsSync(d1State)) {
  try {
    rmSync(d1State, { recursive: true, force: true });
    console.log(`Lokale D1 gelöscht: ${d1State}`);
  } catch (err) {
    console.error(
      'Lokale D1 konnte nicht gelöscht werden. Läuft noch `npm run dev`? Bitte beenden und erneut versuchen.',
    );
    console.error(err);
    process.exit(1);
  }
} else {
  console.log('Keine lokale D1 vorhanden – lege sie neu an.');
}
if (existsSync(r2State)) {
  rmSync(r2State, { recursive: true, force: true });
  console.log(`Lokale Dateien (R2) gelöscht: ${r2State}`);
}

wrangler(['d1', 'migrations', 'apply', 'printqueue', '--local']);
wrangler(['d1', 'execute', 'printqueue', '--local', '--file=db/seed.sql']);
wrangler([
  'd1',
  'execute',
  'printqueue',
  '--local',
  '--command',
  'SELECT (SELECT count(*) FROM users) AS nutzer, (SELECT count(*) FROM jobs) AS auftraege, (SELECT count(*) FROM items) AS teile',
]);
console.log('\nFertig: lokale DB neu angelegt. Anmelden z. B. als „Admin“ mit PIN 1234 (siehe db/seed.sql).');
