// Lokale D1 und lokale Fotos (R2) löschen, Migrationen anwenden und Beispieldaten laden.
// Plattformübergreifend (Windows/macOS/Linux): ruft wrangler direkt über Node auf, ohne Shell.
// Achtung: Der Dev-Server (`npm run dev`) sollte dabei nicht laufen, da er die DB-Datei offen hält.

import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const d1State = join(root, '.wrangler', 'state', 'v3', 'd1');
// Die Beispieldaten haben keine Fotos; alte lokale Bilder wären danach verwaist.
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
  console.log(`Lokale Fotos (R2) gelöscht: ${r2State}`);
}

wrangler(['d1', 'migrations', 'apply', 'inventory', '--local']);
wrangler(['d1', 'execute', 'inventory', '--local', '--file=db/seed.sql']);
wrangler([
  'd1',
  'execute',
  'inventory',
  '--local',
  '--command',
  'SELECT (SELECT count(*) FROM locations) AS orte, (SELECT count(*) FROM items) AS teile',
]);
console.log('\nFertig: lokale DB neu angelegt und mit Beispieldaten gefüllt.');
