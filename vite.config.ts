import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { accentCss } from './scripts/accent.ts';
import { escapeHtml, instanceConfig } from './scripts/app-config.ts';
import { APPLE_TOUCH_ICON, MANIFEST_ICONS, checkIconFiles, iconFile } from './scripts/icon-files.ts';
import { loadAppConfig } from './scripts/load-app-config.ts';
import { START_WATCHDOG_MARKER, buildStartWatchdog } from './scripts/start-watchdog.ts';
import { INSTALL_TEXTS, appNamesFor } from './src/shared/i18n/appNames.ts';

// app.config.ts together with app.config.local.json or APP_CONFIG_JSON (see README, “Configure”).
const appConfig = loadAppConfig();
const instance = instanceConfig(appConfig);
// Manifest and index.html in the default language of the instance (the app itself follows the account's choice).
const names = appNamesFor(instance, instance.language);
const install = INSTALL_TEXTS[instance.language];

// The icons in public/ must fit the names of scripts/icon-files.ts (stops here otherwise).
checkIconFiles(new URL('./public/', import.meta.url));

// Background of the app (--ground of the light mode in index.css).
const BACKGROUND = '#f1f1f1';

// The start watchdog (src/client/startWatchdog.ts) as an inline script at its marker in index.html, in the build
// only: the dev server has no service worker, and an error while editing should show Vite's overlay, not a reload.
async function withStartWatchdog(html: string, build: boolean): Promise<string> {
  if (!html.includes(START_WATCHDOG_MARKER)) {
    throw new Error(`index.html: ${START_WATCHDOG_MARKER} is missing`);
  }
  const script = build ? `<script>${await buildStartWatchdog()}</script>` : '';
  return html.replace(START_WATCHDOG_MARKER, script);
}

// The inventory section is for admins (and, read-only, people with an inventory permission, who load its everyday
// chunk when they open it); everybody else should not download it. Its pages are lazy chunks; but
// the service worker precaches every chunk it is told about, for everybody. So the chunks that are reachable
// only through a page of the inventory (its screens, the QR code and the scanner library) are taken out of the
// precache. Decided from the real chunk graph, not from names: a chunk the rest of the app also needs stays in.
// Admins get them through the runtime cache instead (`inventory-code-v2` below, warmed by preloadInventory()).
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
  // Language and names for client and Worker (src/shared/i18n/instance.ts).
  define: { __APP_CONFIG__: JSON.stringify(instance) },
  server: {
    // A fixed port instead of Vite's default 5173; the docs refer to 5174.
    port: 5174,
    // Testing on a phone through a Cloudflare quick tunnel (HTTPS, see docs/DEPLOY.md).
    allowedHosts: ['.trycloudflare.com'],
  },
  preview: { port: 5174 },
  // Keep legal comments (`/*!`, `@license`) when minifying: Vite 8 drops them by default, and the MIT notices of the
  // bundled code must travel with it (go2rtc's player: components/printer/cameraPlayer.ts).
  build: { rolldownOptions: { output: { comments: { legal: true } } } },
  plugins: [
    {
      // From app.config.ts: language, the app name as the page title, description, the accent colour as CSS
      // variables and as `data-accent` on <html> (index.css turns them into the Tailwind colour `accent` and sets
      // the exact tones of the default accent). Plus the Apple touch icon, whose
      // file name carries the icon revision (scripts/icon-files.ts), and the start watchdog (build only).
      name: 'app-config',
      transformIndexHtml: async (html, ctx) => ({
        html: (await withStartWatchdog(html, !ctx.server))
          .replace(
            /<html lang="[^"]*">/,
            `<html lang="${instance.language}" data-accent="${appConfig.accentColor}">`,
          )
          .replace(/<title>.*?<\/title>/, `<title>${escapeHtml(names.appName)}</title>`)
          .replace(
            /<meta name="description" content="[^"]*" \/>/,
            `<meta name="description" content="${escapeHtml(install.description)}" />`,
          )
          .replace(/<noscript>.*?<\/noscript>/, `<noscript>${escapeHtml(install.noscript)}</noscript>`),
        tags: [
          { tag: 'style', children: accentCss(appConfig.accentColor), injectTo: 'head' },
          { tag: 'link', attrs: { rel: 'apple-touch-icon', href: `/${APPLE_TOUCH_ICON}` }, injectTo: 'head' },
        ],
      }),
    },
    react(),
    tailwindcss(),
    inventoryChunks,
    VitePWA({
      registerType: 'prompt',
      // UpdatePrompt takes care of the registration (virtual:pwa-register/react).
      injectRegister: false,
      includeAssets: ['favicon.ico', APPLE_TOUCH_ICON, 'icon.svg'],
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
        icons: MANIFEST_ICONS,
        shortcuts: [
          {
            name: install.newJob,
            short_name: install.newJobShort,
            description: install.newJobDescription,
            url: '/job/new',
            icons: [{ src: iconFile('transparent', 192), sizes: '192x192', type: 'image/png' }],
          },
        ],
      },
      workbox: {
        // Fresh cache names after 1.7.2: the precache is `app-precache-v2-<scope>` (Workbox's default prefix
        // `workbox` replaced), the runtime caches for code carry `-v2`. Devices that kept the SPA fallback (HTML) as
        // a script fetch everything anew; public/sw-repair.js deletes the old caches on activate. Keep the names in
        // step with its list of old names (test/unit/swRepair.test.ts checks that it never deletes one of these).
        cacheId: 'app',
        // Fonts: the Latin subsets (German included) are precached, the rest is cached when a text needs it.
        globPatterns: ['**/*.{js,css,html}', '**/*-latin-{wght,wdth}-normal-*.woff2'],
        // three.js (3D preview) is not precached; it lands in the runtime cache when first opened.
        // The zxing WASM of the scanner (about 1 MB) likewise: loaded when needed, then cached at runtime.
        globIgnores: ['**/assets/three-*.js', '**/assets/ModelViewer-*.js', '**/*.wasm'],
        // The chunks of the inventory section stay out of the precache (see inventoryChunks above).
        manifestTransforms: [
          (entries) => ({
            manifest: entries.filter((entry) => !inventoryOnlyChunks.has(entry.url)),
            warnings: [],
          }),
        ],
        // Repair (old caches, taking over when no open page answers) – public/sw-repair.js; push notifications
        // (push, notificationclick) – public/push-sw.js. Both run before precacheAndRoute.
        importScripts: ['/sw-repair.js', '/push-sw.js'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        // Every rule is for this origin only: the bridge (another origin, called by admins) has paths such as
        // /api/… too, and its answers must never land in a cache.
        runtimeCaching: [
          {
            // Reading offline: the lists come from the network, after 3 s or offline from the cache.
            urlPattern: ({ url, request, sameOrigin }) =>
              sameOrigin && request.method === 'GET' && /^\/api\/(jobs|admin\/jobs)$/.test(url.pathname),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'api-data',
              networkTimeoutSeconds: 3,
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && /^\/assets\/[\w-]+\.woff2$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'fonts',
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 20 },
            },
          },
          {
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin && /^\/assets\/(three|ModelViewer)-[\w-]+\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'viewer-code-v2',
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 6 },
            },
          },
          {
            // Inventory: lists and status from the network, after 3 s or offline from the cache. Items and
            // categories come from /api/inventory/ (everybody who may read), the rest from /api/admin/inventory/.
            // The names of the two inventory caches start with `api-`: signing out clears them (useLogout).
            urlPattern: ({ url, request, sameOrigin }) =>
              sameOrigin &&
              request.method === 'GET' &&
              (/^\/api\/admin\/inventory\/(items|locations|categories|status)$/.test(url.pathname) ||
                /^\/api\/inventory\/(items|categories)$/.test(url.pathname)),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'api-inventory',
              networkTimeoutSeconds: 3,
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // Photos of items: the key changes with every new photo.
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin && /^\/api\/(admin\/)?inventory\/images\//.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'api-inventory-images',
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 500, maxAgeSeconds: 60 * 24 * 60 * 60 },
            },
          },
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.endsWith('.wasm'),
            handler: 'CacheFirst',
            options: { cacheName: 'zxing-wasm', cacheableResponse: { statuses: [200] } },
          },
          {
            // Code that is not in the precache: after the viewer above that is the inventory section. Precached
            // files never get here, the precache answers first. File names carry a hash, so cache first.
            urlPattern: ({ url, sameOrigin }) => sameOrigin && /^\/assets\/[\w.-]+\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'inventory-code-v2',
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 60 },
            },
          },
          {
            // Cache only photos (file name .webp/.jpg), no large STL files; plus the spool photos of the inventory.
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin &&
              (/^\/api\/files\/\d+\/.+\.(webp|jpg)$/i.test(url.pathname) ||
                /^\/api\/filaments\/\d+\/image\//.test(url.pathname)),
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
