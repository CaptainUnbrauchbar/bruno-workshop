// Nutzer direkt in D1 anlegen oder dessen PIN zurücksetzen – für die Ersteinrichtung des ersten Admins und als
// Notfall-Zugang, falls die Admin-PIN vergessen ist. Alle weiteren Nutzer legt der Admin in der App an.
//
//   npm run user:create -- --name "Flo" --admin            lokal
//   npm run user:create -- --name "Flo" --admin --remote   in der Cloudflare-D1
//
// Admins brauchen eine PIN oder ein Passwort mit mindestens 8 Zeichen (ADMIN_PIN_MIN), andere mindestens 4.
// Die PIN wird verdeckt abgefragt (`--pin 1234` geht auch, landet dann aber in der Shell-Historie).
// Gibt es den Namen schon, werden PIN und Rolle überschrieben, das Konto aktiviert und alle Geräte abgemeldet.
// `--print-sql` gibt nur das SQL aus (z. B. für db/seed.sql). Läuft direkt mit Node (Type Stripping).

import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ADMIN_PIN_MIN } from '../src/shared/jobs.ts';
import { hashPin } from '../src/worker/lib/pin.ts';

const DATABASE = 'printqueue';

const { values } = parseArgs({
  options: {
    name: { type: 'string' },
    pin: { type: 'string' },
    admin: { type: 'boolean', default: false },
    remote: { type: 'boolean', default: false },
    'print-sql': { type: 'boolean', default: false },
  },
});

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

/** Liest eine Eingabe, ohne sie anzuzeigen (Sternchen). Ohne Terminal: normale Zeile von stdin. */
function askHidden(question: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) return ask(question);
  return new Promise((resolvePin, reject) => {
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const cleanup = () => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write('\n');
    };
    function onData(chunk: string) {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          cleanup();
          resolvePin(value);
          return;
        }
        if (ch === '\u0003') {
          cleanup();
          reject(new Error('Abgebrochen.'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          if (value) {
            value = value.slice(0, -1);
            process.stdout.write('\b \b');
          }
          continue;
        }
        value += ch;
        process.stdout.write('*');
      }
    }
    stdin.on('data', onData);
  });
}

const sqlString = (value: string) => `'${value.replace(/'/g, "''")}'`;

async function main() {
  const name = (values.name ?? (await ask('Name: '))).trim();
  if (name.length < 1 || name.length > 40) throw new Error('Der Name braucht 1–40 Zeichen.');

  const minLength = values.admin ? ADMIN_PIN_MIN : 4;
  let pin = values.pin;
  if (pin === undefined) {
    pin = await askHidden(
      values.admin
        ? `PIN oder Passwort (${minLength}–32 Zeichen): `
        : 'PIN (4–32 Zeichen, empfohlen 6 Ziffern): ',
    );
    const again = await askHidden('PIN wiederholen: ');
    if (pin !== again) throw new Error('Die PINs stimmen nicht überein.');
  }
  if (!/^\S{4,32}$/.test(pin)) throw new Error('Die PIN braucht 4–32 Zeichen ohne Leerzeichen.');
  if (pin.length < minLength) {
    throw new Error(`Admins brauchen eine PIN oder ein Passwort mit mindestens ${minLength} Zeichen.`);
  }

  const role = values.admin ? 'admin' : 'user';
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const sql =
    `INSERT INTO users (name, pin_hash, role, active, created_at, updated_at) ` +
    `VALUES (${sqlString(name)}, ${sqlString(await hashPin(pin))}, '${role}', 1, '${now}', '${now}') ` +
    `ON CONFLICT (name) DO UPDATE SET pin_hash = excluded.pin_hash, role = excluded.role, active = 1, ` +
    `updated_at = excluded.updated_at; ` +
    `DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE name = ${sqlString(name)} COLLATE NOCASE); ` +
    // Notfall-Zugang: eine Login-Sperre des Namens aufheben (src/worker/services/loginAttempts.ts).
    `DELETE FROM login_attempts WHERE key IN (${sqlString(`name:${name.toLowerCase()}`)}, ${sqlString(`day:${name.toLowerCase()}`)});`;

  if (values['print-sql']) {
    console.log(sql);
    return;
  }

  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const require = createRequire(import.meta.url);
  const wranglerBin = join(dirname(require.resolve('wrangler/package.json')), 'bin', 'wrangler.js');
  const target = values.remote ? '--remote' : '--local';
  console.log(`\nLege ${role === 'admin' ? 'Admin' : 'Nutzer'} „${name}“ an (${target.slice(2)}) …`);
  const result = spawnSync(
    process.execPath,
    [wranglerBin, 'd1', 'execute', DATABASE, target, '--command', sql],
    { cwd: root, stdio: 'inherit', env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' } },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`wrangler ist mit Code ${result.status} fehlgeschlagen.`);
  console.log(`\nFertig. „${name}“ kann sich jetzt mit der PIN anmelden.`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
