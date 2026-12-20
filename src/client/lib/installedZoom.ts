// No pinch or double-tap zoom in the installed app; a browser tab keeps zoom, for accessibility
// (docs/ARCHITECTURE.md, “PWA and offline”). Three layers, because the platforms honour different ones:
// - Android (Chrome) honours `maximum-scale=1, user-scalable=no` in the viewport meta: added here at runtime
//   (lib/viewport.ts decides the content).
// - iOS ignores both; index.css lets the page pan only (`touch-action: pan-x pan-y` under the same display mode),
//   which ends pinch and double-tap zoom, and here iOS's own pinch events (`gesturestart`, `gesturechange`) are
//   cancelled.
// - Fields keep 16 px text on touch screens (`.input` in index.css), so iOS does not zoom into a focused one.

import { INSTALLED_DISPLAY_MODE, viewportContent } from './viewport';

/** Locks zoom while the app runs installed and follows changes of the display mode. Call once, before rendering. */
export function lockZoomWhenInstalled(): void {
  const media = window.matchMedia(INSTALLED_DISPLAY_MODE);
  // Older iPhones tell a home screen app only through `navigator.standalone` (as in lib/push.ts).
  const installed = () =>
    media.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

  const apply = () => {
    const meta = document.querySelector('meta[name="viewport"]');
    if (!meta) return;
    meta.setAttribute('content', viewportContent(meta.getAttribute('content') ?? '', installed()));
  };

  // iOS's pinch, which `user-scalable=no` does not stop; not passive, or preventDefault would be ignored. Taps,
  // scrolling and the 3D preview's own pinch (pointer events) are no gesture events and stay.
  const stopPinch = (event: Event) => {
    if (installed()) event.preventDefault();
  };
  document.addEventListener('gesturestart', stopPinch, { passive: false });
  document.addEventListener('gesturechange', stopPinch, { passive: false });

  apply();
  media.addEventListener('change', apply);
}
