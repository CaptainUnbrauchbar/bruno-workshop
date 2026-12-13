// App-Icons aus public/icon.svg erzeugen: `npm run pwa-assets` (färbt das SVG vorher per scripts/icons.ts in der
// Akzentfarbe aus app.config.ts; Ergebnis wird eingecheckt).
import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config';
import { accentHex } from './scripts/accent.ts';
import { loadAppConfig } from './scripts/load-app-config.ts';

// Maskierbare Icons und Apple-Touch-Icon bekommen die Akzentfarbe als Hintergrund statt Weiß.
const background = { fit: 'contain', background: accentHex(loadAppConfig().accentColor) } as const;

export default defineConfig({
  headLinkOptions: { preset: '2023' },
  preset: {
    ...minimal2023Preset,
    maskable: { ...minimal2023Preset.maskable, resizeOptions: background },
    apple: { ...minimal2023Preset.apple, resizeOptions: background },
  },
  images: ['public/icon.svg'],
});
