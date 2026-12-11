// App-Icons aus public/icon.svg erzeugen: `npm run pwa-assets` (Ergebnis wird eingecheckt).
import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config';

// Maskierbare Icons und Apple-Touch-Icon bekommen den Bernstein-Hintergrund statt Weiß.
const amber = { fit: 'contain', background: '#fbbf24' } as const;

export default defineConfig({
  headLinkOptions: { preset: '2023' },
  preset: {
    ...minimal2023Preset,
    maskable: { ...minimal2023Preset.maskable, resizeOptions: amber },
    apple: { ...minimal2023Preset.apple, resizeOptions: amber },
  },
  images: ['public/icon.svg'],
});
