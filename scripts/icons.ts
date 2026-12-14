// Colours the background of public/icon.svg in the accent colour of app.config.ts. Part of
// `npm run pwa-assets`, which then generates the PNG icons from the SVG.
import { readFileSync, writeFileSync } from 'node:fs';
import { accentHex } from './accent.ts';
import { loadAppConfig } from './load-app-config.ts';

const file = new URL('../public/icon.svg', import.meta.url);
const background = /(<rect width="512" height="512" rx="112" fill=")#[\da-f]{6}(")/i;
const svg = readFileSync(file, 'utf8');
if (!background.test(svg)) {
  throw new Error(
    'public/icon.svg: background <rect width="512" height="512" rx="112" fill="#…"> is missing',
  );
}
const config = loadAppConfig();
const hex = accentHex(config.accentColor);
writeFileSync(file, svg.replace(background, `$1${hex}$2`));
console.log(`public/icon.svg: background ${hex} (${config.accentColor})`);
