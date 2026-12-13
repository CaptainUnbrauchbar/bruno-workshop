import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { accentCss } from './scripts/accent.ts';
import { escapeHtml, type AppNames } from './scripts/app-config.ts';
import { loadAppConfig } from './scripts/load-app-config.ts';

// app.config.ts samt app.config.local.json bzw. APP_CONFIG_JSON (siehe README, „Anpassen“).
const appConfig = loadAppConfig();
const names: AppNames = {
  appName: appConfig.appName,
  shortName: appConfig.shortName,
  inventoryTitle: appConfig.inventoryTitle,
};

// Hintergrund der App (stone-100).
const BACKGROUND = '#f5f5f4';

export default defineConfig({
  // Namen für den Client (src/client/lib/appConfig.ts).
  define: { __APP_CONFIG__: JSON.stringify(names) },
  server: {
    // Handy-Test über einen Cloudflare-Quick-Tunnel (HTTPS, siehe docs/DEPLOY.md).
    allowedHosts: ['.trycloudflare.com'],
  },
  plugins: [
    {
      // Aus app.config.ts: App-Name als Seitentitel, Akzentfarbe als CSS-Variablen (index.css macht daraus die
      // Tailwind-Farbe `accent`).
      name: 'app-config',
      transformIndexHtml: (html) => ({
        html: html.replace(/<title>.*?<\/title>/, `<title>${escapeHtml(appConfig.appName)}</title>`),
        tags: [{ tag: 'style', children: accentCss(appConfig.accentColor), injectTo: 'head' }],
      }),
    },
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      // Registrierung übernimmt UpdatePrompt (virtual:pwa-register/react).
      injectRegister: false,
      includeAssets: ['favicon.ico', 'apple-touch-icon-180x180.png', 'icon.svg'],
      manifest: {
        name: appConfig.appName,
        short_name: appConfig.shortName,
        description: 'Kleinteile, Bauteile und 3D-Druck-Filamente der Werkstatt',
        lang: 'de',
        dir: 'ltr',
        start_url: '/',
        scope: '/',
        id: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: BACKGROUND,
        theme_color: BACKGROUND,
        categories: ['productivity', 'utilities'],
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          {
            name: 'Scannen',
            short_name: 'Scannen',
            description: 'QR-Etikett scannen',
            url: '/scan',
            icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: 'Neues Teil',
            short_name: 'Neu',
            description: 'Teil anlegen',
            url: '/item/new',
            icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
        ],
      },
      workbox: {
        // Icons und Manifest ergänzt das Plugin selbst (includeAssets, Manifest-Icons).
        globPatterns: ['**/*.{js,css,html}'],
        // zxing-WASM (~1 MB) nur bei Bedarf laden und dann zur Laufzeit cachen.
        globIgnores: ['**/*.wasm'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // Offline lesen: Listen kommen aus dem Netz, nach 3 s oder offline aus dem Cache.
            urlPattern: ({ url, request }) =>
              request.method === 'GET' && /^\/api\/(items|locations|categories)$/.test(url.pathname),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'api-data',
              networkTimeoutSeconds: 3,
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/api/images/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'api-images',
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 500, maxAgeSeconds: 60 * 24 * 60 * 60 },
            },
          },
          {
            urlPattern: ({ url }) => url.pathname.endsWith('.wasm'),
            handler: 'CacheFirst',
            options: { cacheName: 'zxing-wasm', cacheableResponse: { statuses: [200] } },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
    cloudflare(),
  ],
});
