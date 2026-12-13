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
  queueTitle: appConfig.queueTitle,
};

// Hintergrund der App (stone-100).
const BACKGROUND = '#f5f5f4';

export default defineConfig({
  // Namen für den Client (src/client/lib/appConfig.ts).
  define: { __APP_CONFIG__: JSON.stringify(names) },
  server: {
    // 5173 belegt die Inventar-App; beide sollen gleichzeitig laufen können (Filamentauswahl).
    port: 5174,
    // Handy-Test über einen Cloudflare-Quick-Tunnel (HTTPS, siehe docs/DEPLOY.md).
    allowedHosts: ['.trycloudflare.com'],
    // Submodul mit der Inventar-App (eigenes Projekt, falls ausgecheckt) nicht beobachten.
    watch: { ignored: ['**/inventory-app/**'] },
  },
  preview: { port: 5174 },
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
        description: 'Druckaufträge für 3D- und Papierdrucker einreichen und verfolgen',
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
            name: 'Neuer Auftrag',
            short_name: 'Neu',
            description: 'Druckauftrag einreichen',
            url: '/job/new',
            icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html}'],
        // three.js (3D-Vorschau) nicht vorab laden; beim ersten Öffnen landet es im Laufzeit-Cache.
        globIgnores: ['**/assets/three-*.js', '**/assets/ModelViewer-*.js'],
        // Push-Benachrichtigungen (push, notificationclick) – public/push-sw.js
        importScripts: ['/push-sw.js'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // Offline lesen: Listen kommen aus dem Netz, nach 3 s oder offline aus dem Cache.
            urlPattern: ({ url, request }) =>
              request.method === 'GET' && /^\/api\/(jobs|admin\/jobs)$/.test(url.pathname),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'api-data',
              networkTimeoutSeconds: 3,
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            urlPattern: ({ url }) => /^\/assets\/(three|ModelViewer)-[\w-]+\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'viewer-code',
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 6 },
            },
          },
          {
            // Nur Fotos (Dateiname .webp/.jpg) cachen, keine großen STL-Dateien; dazu Spulenfotos aus dem Inventar.
            urlPattern: ({ url }) =>
              /^\/api\/files\/\d+\/.+\.(webp|jpg)$/i.test(url.pathname) ||
              /^\/api\/filaments\/\d+\/image\//.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'api-images',
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 300, maxAgeSeconds: 60 * 24 * 60 * 60 },
            },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
    cloudflare(),
  ],
});
