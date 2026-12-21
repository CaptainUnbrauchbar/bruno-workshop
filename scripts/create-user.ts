// Creates a user directly in D1 or resets their PIN – for setting up the first admin, and as emergency access in
// case the admin PIN is forgotten. The admin creates all other users in the app.
//
//   npm run user:create -- --name "Admin" --admin            locally
//   npm run user:create -- --name "Admin" --admin --remote   in the Cloudflare D1
//
// Admins need a PIN or password of at least 8 characters (ADMIN_PIN_MIN), everybody else at least 4.
// The PIN is asked for without echoing it (`--pin 1234` works too, but then ends up in the shell history).
// If the name exists already, PIN and role are overwritten, the account is activated and all devices are signed out.
// A new user (not admin) gets the default permissions of the app (DEFAULT_PERMISSIONS); an existing one keeps theirs.
// `--print-sql` only prints the SQL (e.g. for db/seed.sql). Runs directly with Node (type stripping).

import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ADMIN_PIN_MIN } from '../src/shared/jobs.ts';
import { DEFAULT_PERMISSIONS } from '../src/shared/permissions.ts';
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

/** Reads an input without showing it (asterisks). Without a terminal: an ordinary line from stdin. */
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
          reject(new Error('Cancelled.'));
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
  if (name.length < 1 || name.length > 40) throw new Error('The name needs 1–40 characters.');

  const minLength = values.admin ? ADMIN_PIN_MIN : 4;
  let pin = values.pin;
  if (pin === undefined) {
    pin = await askHidden(
      values.admin
        ? `PIN or password (${minLength}–32 characters): `
        : 'PIN (4–32 characters, 6 digits recommended): ',
    );
    const again = await askHidden('Repeat the PIN: ');
    if (pin !== again) throw new Error('The PINs do not match.');
  }
  if (!/^\S{4,32}$/.test(pin)) throw new Error('The PIN needs 4–32 characters without spaces.');
  if (pin.length < minLength) {
    throw new Error(`Admins need a PIN or password of at least ${minLength} characters.`);
  }

  const role = values.admin ? 'admin' : 'user';
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const sql =
    `INSERT INTO users (name, pin_hash, role, active, created_at, updated_at) ` +
    `VALUES (${sqlString(name)}, ${sqlString(await hashPin(pin))}, '${role}', 1, '${now}', '${now}') ` +
    `ON CONFLICT (name) DO UPDATE SET pin_hash = excluded.pin_hash, role = excluded.role, active = 1, ` +
    `updated_at = excluded.updated_at; ` +
    // Only a row created by this very statement has created_at = now: an existing person keeps their permissions.
    `INSERT OR IGNORE INTO user_permissions (user_id, permission) SELECT u.id, p.value FROM users u, ` +
    `json_each(${sqlString(JSON.stringify(DEFAULT_PERMISSIONS))}) p WHERE u.name = ${sqlString(name)} COLLATE NOCASE ` +
    `AND u.role = 'user' AND u.created_at = '${now}'; ` +
    `DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE name = ${sqlString(name)} COLLATE NOCASE); ` +
    // Emergency access: lift a sign-in lock of the name (src/worker/services/loginAttempts.ts).
    `DELETE FROM login_attempts WHERE key IN (${sqlString(`name:${name.toLowerCase()}`)}, ${sqlString(`day:${name.toLowerCase()}`)});`;

  if (values['print-sql']) {
    console.log(sql);
    return;
  }

  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const require = createRequire(import.meta.url);
  const wranglerBin = join(dirname(require.resolve('wrangler/package.json')), 'bin', 'wrangler.js');
  const target = values.remote ? '--remote' : '--local';
  console.log(`\nCreating ${role === 'admin' ? 'admin' : 'user'} “${name}” (${target.slice(2)}) …`);
  const result = spawnSync(
    process.execPath,
    [wranglerBin, 'd1', 'execute', DATABASE, target, '--command', sql],
    { cwd: root, stdio: 'inherit', env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' } },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`wrangler failed with code ${result.status}.`);
  console.log(`\nDone. “${name}” can sign in with the PIN now.`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
