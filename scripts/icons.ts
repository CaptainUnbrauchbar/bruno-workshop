// Colours the background of public/icon.svg in the accent colour of app.config.ts and removes the generated PNG
// icons. Part of `npm run pwa-assets`, which then generates them anew from the SVG (with the names of
// scripts/icon-files.ts; without the removal the files of an older revision would stay behind).
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { accentHex } from './accent.ts';
import { GENERATED_ICON } from './icon-files.ts';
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

const publicDir = new URL('../public/', import.meta.url);
for (const name of readdirSync(publicDir)) {
  if (GENERATED_ICON.test(name)) rmSync(new URL(name, publicDir));
}
