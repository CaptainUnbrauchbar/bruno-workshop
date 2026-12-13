// Färbt den Hintergrund von public/icon.svg in der Akzentfarbe aus app.config.ts. Teil von
// `npm run pwa-assets`, das danach die PNG-Icons aus dem SVG erzeugt.
import { readFileSync, writeFileSync } from 'node:fs';
import { accentHex } from './accent.ts';
import { loadAppConfig } from './load-app-config.ts';

const file = new URL('../public/icon.svg', import.meta.url);
const background = /(<rect width="512" height="512" rx="112" fill=")#[\da-f]{6}(")/i;
const svg = readFileSync(file, 'utf8');
if (!background.test(svg)) {
  throw new Error('public/icon.svg: Hintergrund <rect width="512" height="512" rx="112" fill="#…"> fehlt');
}
const config = loadAppConfig();
const hex = accentHex(config.accentColor);
writeFileSync(file, svg.replace(background, `$1${hex}$2`));
console.log(`public/icon.svg: Hintergrund ${hex} (${config.accentColor})`);
