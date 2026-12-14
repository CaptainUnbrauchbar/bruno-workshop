// Generates the app icons from public/icon.svg: `npm run pwa-assets` (colours the SVG first through scripts/icons.ts
// in the accent colour of app.config.ts; the result is checked in).
import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config';
import { accentHex } from './scripts/accent.ts';
import { iconFile } from './scripts/icon-files.ts';
import { loadAppConfig } from './scripts/load-app-config.ts';

// Maskable icons and the Apple touch icon get the accent colour as their background instead of white.
const background = { fit: 'contain', background: accentHex(loadAppConfig().accentColor) } as const;

export default defineConfig({
  headLinkOptions: { preset: '2023' },
  preset: {
    ...minimal2023Preset,
    // File names with the icon revision (scripts/icon-files.ts).
    assetName: (type, size) => iconFile(type, size.width, size.height),
    maskable: { ...minimal2023Preset.maskable, resizeOptions: background },
    apple: { ...minimal2023Preset.apple, resizeOptions: background },
  },
  images: ['public/icon.svg'],
});
