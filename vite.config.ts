import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// PWA-Plugin folgt in Phase 3.
export default defineConfig({
  plugins: [react(), tailwindcss(), cloudflare()],
});
