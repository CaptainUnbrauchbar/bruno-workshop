// What a page fixes above the bottom navigation on the phone (the inventory's search panel, the floating "+" of the
// locations): `--bottom-panel` carries its height, so toasts (components/Toaster.tsx) sit above it.

import { useEffect, type RefObject } from 'react';

/** Keeps `--bottom-panel` at the height of `ref` while it is `position: fixed`, otherwise at 0. */
export function useBottomPanelHeight(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const root = document.documentElement;
    const update = () => {
      const fixed = getComputedStyle(element).position === 'fixed';
      root.style.setProperty('--bottom-panel', fixed ? `${element.offsetHeight}px` : '0px');
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    window.addEventListener('resize', update);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
      root.style.removeProperty('--bottom-panel');
    };
  }, [ref]);
}
