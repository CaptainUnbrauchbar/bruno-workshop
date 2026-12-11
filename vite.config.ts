import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';

// Phase 1: nur Worker + Platzhalter-Seite. React, Tailwind und PWA folgen in Phase 2/3.
export default defineConfig({
  plugins: [cloudflare()],
});
