// File names of the generated app icons: pwa-assets.config.ts writes them, scripts/icons.ts removes old ones,
// vite.config.ts puts them into the manifest and the page head, public/push-sw.js names two of them by hand.
//
// The names carry a revision. An installed app or a home-screen shortcut keeps the icon it once loaded, and a
// phone renews it only when it sees that the icons in the manifest changed; new file names make that certain.
// So a new icon (another design or another accent colour) gets a new revision: raise ICON_REVISION, run
// `npm run pwa-assets`, and change the two names in public/push-sw.js. The build stops if a file is missing.
import { existsSync, readFileSync } from 'node:fs';
import type { IconResource } from 'vite-plugin-pwa';

export const ICON_REVISION = 5;

type IconType = 'transparent' | 'maskable' | 'apple';

const PREFIX: Record<IconType, string> = {
  transparent: 'pwa',
  maskable: 'maskable-icon',
  apple: 'apple-touch-icon',
};

/** For example `pwa-192x192-v3.png`. */
export function iconFile(type: IconType, width: number, height = width): string {
  return `${PREFIX[type]}-${width}x${height}-v${ICON_REVISION}.png`;
}

/** Generated icons of every revision, the ones from before the revisions included. */
export const GENERATED_ICON = /^(pwa|maskable-icon|apple-touch-icon)-\d+x\d+(-v\d+)?\.png$/;

export const APPLE_TOUCH_ICON = iconFile('apple', 180);

export const MANIFEST_ICONS: IconResource[] = [
  { src: iconFile('transparent', 64), sizes: '64x64', type: 'image/png' },
  { src: iconFile('transparent', 192), sizes: '192x192', type: 'image/png' },
  { src: iconFile('transparent', 512), sizes: '512x512', type: 'image/png' },
  { src: iconFile('maskable', 512), sizes: '512x512', type: 'image/png', purpose: 'maskable' },
];

/**
 * Throws if an icon that the manifest, the page head or public/push-sw.js names is not in `publicDir`: the icons
 * were not generated for this revision, or push-sw.js still names an old one.
 */
export function checkIconFiles(publicDir: URL): void {
  const pushSw = readFileSync(new URL('push-sw.js', publicDir), 'utf8');
  const named = [
    ...MANIFEST_ICONS.map((icon) => icon.src),
    APPLE_TOUCH_ICON,
    ...Array.from(pushSw.matchAll(/'\/([\w-]+\.png)'/g), (match) => match[1] ?? ''),
  ];
  const missing = [...new Set(named)].filter((name) => !existsSync(new URL(name, publicDir)));
  if (missing.length > 0) {
    throw new Error(
      `public/ lacks ${missing.join(', ')}: run \`npm run pwa-assets\` and check the names in ` +
        `public/push-sw.js (icon revision ${ICON_REVISION}, scripts/icon-files.ts)`,
    );
  }
}
