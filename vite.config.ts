import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { accentCss } from './scripts/accent.ts';
import { escapeHtml, instanceConfig } from './scripts/app-config.ts';
import { loadAppConfig } from './scripts/load-app-config.ts';
import { INSTALL_TEXTS, appNamesFor } from './src/shared/i18n/appNames.ts';

// app.config.ts samt app.config.local.json bzw. APP_CONFIG_JSON (siehe README, „Anpassen“).
const appConfig = loadAppConfig();
const instance = instanceConfig(appConfig);
// Manifest und index.html in der Standardsprache der Instanz (die App selbst folgt der Wahl im Konto).
const names = appNamesFor(instance, instance.language);
const install = INSTALL_TEXTS[instance.language];

// Hintergrund der App (stone-100).
const BACKGROUND = '#f5f5f4';

// The inventory section is for admins only, and friends should not download it. Its pages are lazy chunks; but
// the service worker precaches every chunk it is told about, for everybody. So the chunks that are reachable
// only through a page of the inventory (its screens, the QR code and the scanner library) are taken out of the
// precache. Decided from the real chunk graph, not from names: a chunk the rest of the app also needs stays in.
// Admins get them through the runtime cache instead (`inventory-code` below, warmed by preloadInventory()).
const INVENTORY_PAGE = /\/src\/client\/pages\/inventory\//;
const inventoryOnlyChunks = new Set<string>();

const inventoryChunks: Plugin = {
  name: 'inventory-chunks',
  apply: 'build',
  generateBundle(_options, bundle) {
    const chunks = Object.values(bundle).filter((file) => file.type === 'chunk');
    // Only the client build knows these pages (the worker is built by the same config).
    const isInventoryEntry = (fileName: string) => {
      const chunk = bundle[fileName];
      if (chunk?.type !== 'chunk' || !chunk.isDynamicEntry) return false;
      return INVENTORY_PAGE.test((chunk.facadeModuleId ?? '').replaceAll('\\', '/'));
    };
    if (!chunks.some((chunk) => isInventoryEntry(chunk.fileName))) return;

    // Everything the app reaches without going through a page of the inventory.
    const reachable = new Set<string>();
    const visit = (fileName: string) => {
      const chunk = bundle[fileName];
      if (chunk?.type !== 'chunk' || reachable.has(fileName)) return;
      reachable.add(fileName);
      for (const imported of chunk.imports) visit(imported);
      for (const imported of chunk.dynamicImports) if (!isInventoryEntry(imported)) visit(imported);
    };
    for (const chunk of chunks) if (chunk.isEntry) visit(chunk.fileName);

    inventoryOnlyChunks.clear();
    for (const chunk of chunks) if (!reachable.has(chunk.fileName)) inventoryOnlyChunks.add(chunk.fileName);
  },
};

export default defineConfig({
  // Sprache und Namen für Client und Worker (src/shared/i18n/instance.ts).
  define: { __APP_CONFIG__: JSON.stringify(instance) },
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
      // Aus app.config.ts: Sprache, App-Name als Seitentitel, Beschreibung, Akzentfarbe als CSS-Variablen
      // (index.css macht daraus die Tailwind-Farbe `accent`).
      name: 'app-config',
      transformIndexHtml: (html) => ({
        html: html
          .replace(/<html lang="[^"]*">/, `<html lang="${instance.language}">`)
          .replace(/<title>.*?<\/title>/, `<title>${escapeHtml(names.appName)}</title>`)
          .replace(
            /<meta name="description" content="[^"]*" \/>/,
            `<meta name="description" content="${escapeHtml(install.description)}" />`,
          )
          .replace(/<noscript>.*?<\/noscript>/, `<noscript>${escapeHtml(install.noscript)}</noscript>`),
        tags: [{ tag: 'style', children: accentCss(appConfig.accentColor), injectTo: 'head' }],
      }),
    },
    react(),
    tailwindcss(),
    inventoryChunks,
    VitePWA({
      registerType: 'prompt',
      // Registrierung übernimmt UpdatePrompt (virtual:pwa-register/react).
      injectRegister: false,
      includeAssets: ['favicon.ico', 'apple-touch-icon-180x180.png', 'icon.svg'],
      manifest: {
        name: names.appName,
        short_name: names.shortName,
        description: install.description,
        lang: instance.language,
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
            name: install.newJob,
            short_name: install.newJobShort,
            description: install.newJobDescription,
            url: '/job/new',
            icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html}'],
        // three.js (3D-Vorschau) nicht vorab laden; beim ersten Öffnen landet es im Laufzeit-Cache.
        // The zxing WASM of the scanner (about 1 MB) likewise: loaded when needed, then cached at runtime.
        globIgnores: ['**/assets/three-*.js', '**/assets/ModelViewer-*.js', '**/*.wasm'],
        // The chunks of the inventory section stay out of the precache (see inventoryChunks above).
        manifestTransforms: [
          (entries) => ({
            manifest: entries.filter((entry) => !inventoryOnlyChunks.has(entry.url)),
            warnings: [],
          }),
        ],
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
            // Inventory (admins): lists and status from the network, after 3 s or offline from the cache.
            // The names of the two inventory caches start with `api-`: signing out clears them (useLogout).
            urlPattern: ({ url, request }) =>
              request.method === 'GET' &&
              /^\/api\/admin\/inventory\/(items|locations|categories|status)$/.test(url.pathname),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'api-inventory',
              networkTimeoutSeconds: 3,
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // Photos of items: the key changes with every new photo.
            urlPattern: ({ url }) => url.pathname.startsWith('/api/admin/inventory/images/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'api-inventory-images',
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 500, maxAgeSeconds: 60 * 24 * 60 * 60 },
            },
          },
          {
            urlPattern: ({ url }) => url.pathname.endsWith('.wasm'),
            handler: 'CacheFirst',
            options: { cacheName: 'zxing-wasm', cacheableResponse: { statuses: [200] } },
          },
          {
            // Code that is not in the precache: after the viewer above that is the inventory section. Precached
            // files never get here, the precache answers first. File names carry a hash, so cache first.
            urlPattern: ({ url }) => /^\/assets\/[\w.-]+\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'inventory-code',
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 60 },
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
