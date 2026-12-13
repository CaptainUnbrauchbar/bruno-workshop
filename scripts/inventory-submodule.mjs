// Setzt das Submodul inventory-app auf den neuesten Stand seines Branches (aus .gitmodules), ohne es zu klonen –
// für Arbeitskopien, in denen es bewusst leer bleibt (siehe CLAUDE.md). Danach die Änderung committen.
// Mit ausgechecktem Submodul geht stattdessen `git submodule update --remote inventory-app`.
import { execFileSync } from 'node:child_process';

const PATH = 'inventory-app';
const git = (/** @type {string[]} */ ...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

const url = git('config', '-f', '.gitmodules', `submodule.${PATH}.url`);
const branch = git('config', '-f', '.gitmodules', `submodule.${PATH}.branch`);
const remote = git('ls-remote', url, `refs/heads/${branch}`).split(/\s+/)[0] ?? '';
if (!/^[0-9a-f]{40}$/.test(remote)) throw new Error(`Kein Stand für ${branch} in ${url} gefunden`);

const current = git('ls-files', '--stage', PATH).split(/\s+/)[1] ?? '';
if (current === remote) {
  console.log(`${PATH} ist aktuell (${remote.slice(0, 7)}).`);
} else {
  git('update-index', '--add', '--cacheinfo', `160000,${remote},${PATH}`);
  console.log(`${PATH}: ${current.slice(0, 7) || '–'} → ${remote.slice(0, 7)} vorgemerkt, jetzt committen.`);
}
