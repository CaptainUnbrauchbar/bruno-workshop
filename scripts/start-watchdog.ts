// Builds the start watchdog (src/client/startWatchdog.ts) as the classic inline script that vite.config.ts puts into
// index.html at START_WATCHDOG_MARKER: types stripped, `export` removed, wrapped in a function that calls
// startWatchdog(window, texts) with the texts of every language, minified. Inline, because a separate file could be
// the very thing a broken cache holds wrongly. test/unit/startWatchdog.test.ts runs the result in a VM.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { minify, transformWithOxc } from 'vite';
import type { WatchdogTexts } from '../src/client/startWatchdog.ts';
import { INSTALL_TEXTS } from '../src/shared/i18n/appNames.ts';

/** The place in index.html (right after the theme script, before the entry module that the build adds). */
export const START_WATCHDOG_MARKER = '<!-- start-watchdog -->';

// A path, not a URL: the tests check this file with the Workers' URL type, which node:fs does not take.
const SOURCE = fileURLToPath(new URL('../src/client/startWatchdog.ts', import.meta.url).href);

/** The message texts of every language, from INSTALL_TEXTS (the catalogs may be what failed to load). */
export function startWatchdogTexts(): Record<string, WatchdogTexts> {
  return Object.fromEntries(
    Object.entries(INSTALL_TEXTS).map(([lang, t]) => [
      lang,
      { title: t.startFailedTitle, text: t.startFailedText, reload: t.startFailedReload },
    ]),
  );
}

/** The script, without the <script> tags. */
export async function buildStartWatchdog(): Promise<string> {
  const { code } = await transformWithOxc(readFileSync(SOURCE, 'utf8'), 'startWatchdog.ts', { lang: 'ts' });
  const body = code.replace(/^export (?=const |function )/gm, '');
  if (/^\s*(import|export)\b/m.test(body)) {
    throw new Error(
      'src/client/startWatchdog.ts runs inline in index.html: no imports, only `export const|function`',
    );
  }
  const script = `(function () {\n${body}\nstartWatchdog(window, ${JSON.stringify(startWatchdogTexts())});\n})();`;
  const result = await minify('start-watchdog.js', script, { compress: true, mangle: true, module: false });
  if (result.errors.length > 0) {
    throw new Error(`start watchdog: ${result.errors.map((error) => error.message).join('; ')}`);
  }
  return result.code.trim();
}
