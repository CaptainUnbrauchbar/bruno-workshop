import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { accentCss } from './scripts/accent.ts';
import { escapeHtml, resolveNames, type ClientConfig } from './scripts/app-config.ts';
import { loadAppConfig } from './scripts/load-app-config.ts';
import { APP_TEXTS } from './src/shared/i18n/appTexts.ts';

// app.config.ts samt app.config.local.json bzw. APP_CONFIG_JSON (siehe README, „Anpassen“).
const appConfig = loadAppConfig();
const clientConfig: ClientConfig = {
  language: appConfig.language,
  appName: appConfig.appName,
  shortName: appConfig.shortName,
  inventoryTitle: appConfig.inventoryTitle,
};
// Manifest und index.html in der Standardsprache; eigene Namen gehen vor.
const names = resolveNames(appConfig);
const texts = APP_TEXTS[appConfig.language];

// Hintergrund der App (stone-100).
const BACKGROUND = '#f5f5f4';

export default defineConfig({
  // Sprache und eigene Namen für Client (src/client/lib/appConfig.ts) und Worker (src/worker/lib/i18n.ts).
  define: { __APP_CONFIG__: JSON.stringify(clientConfig) },
  server: {
    // Handy-Test über einen Cloudflare-Quick-Tunnel (HTTPS, siehe docs/DEPLOY.md).
    allowedHosts: ['.trycloudflare.com'],
  },
  plugins: [
    {
      // Aus app.config.ts: Sprache, App-Name als Seitentitel, Beschreibung, Akzentfarbe als CSS-Variablen
      // (index.css macht daraus die Tailwind-Farbe `accent`).
      name: 'app-config',
      transformIndexHtml: (html) => ({
        html: html
          .replace(/<html lang="[^"]*">/, `<html lang="${appConfig.language}">`)
          .replace(/<title>.*?<\/title>/, `<title>${escapeHtml(names.appName)}</title>`)
          .replace(
            /<meta name="description" content="[^"]*" \/>/,
            `<meta name="description" content="${escapeHtml(texts.description)}" />`,
          )
          .replace(/<noscript>.*?<\/noscript>/, `<noscript>${escapeHtml(texts.noscript)}</noscript>`),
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
        name: names.appName,
        short_name: names.shortName,
        description: texts.description,
        lang: appConfig.language,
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
            name: texts.shortcutScan.name,
            short_name: texts.shortcutScan.shortName,
            description: texts.shortcutScan.description,
            url: '/scan',
            icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: texts.shortcutNewItem.name,
            short_name: texts.shortcutNewItem.shortName,
            description: texts.shortcutNewItem.description,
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
