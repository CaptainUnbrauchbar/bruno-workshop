// Wires the swipe decision of lib/swipe.ts to the touch events of the document.

import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { neighbourTab, startsAtEdge, swipeStep } from './swipe';

// Elements in which a horizontal movement means something else: typing and selecting text, sliders, the 3D
// preview, open sheets and dialogs. `data-no-swipe` opts out any other element.
const BLOCKING =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], canvas, dialog, [role="dialog"], [data-no-swipe]';

function blockedTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(BLOCKING)) return true;
  // Something that scrolls sideways itself (a tab row on a narrow screen, a wide table) keeps the gesture.
  for (let node: Element | null = target; node && node !== document.body; node = node.parentElement) {
    const { overflowX } = getComputedStyle(node);
    if ((overflowX === 'auto' || overflowX === 'scroll') && node.scrollWidth > node.clientWidth) return true;
  }
  return false;
}

/**
 * Swipe to the neighbouring tab: left = next, right = previous. `paths` are the tabs' addresses in their visible
 * order, `current` the index of the active one (-1 = none). Listens passively, so scrolling is never held up.
 */
export function useSwipeTabs(paths: readonly string[], current: number): void {
  const navigate = useNavigate();
  const state = useRef({ paths, current });
  state.current = { paths, current };

  useEffect(() => {
    let start: { x: number; y: number; t: number } | null = null;

    const onStart = (event: TouchEvent) => {
      start = null;
      const touch = event.touches[0];
      if (event.touches.length !== 1 || !touch) return;
      if (startsAtEdge(touch.clientX, window.innerWidth) || blockedTarget(event.target)) return;
      start = { x: touch.clientX, y: touch.clientY, t: event.timeStamp };
    };
    const onEnd = (event: TouchEvent) => {
      const touch = event.changedTouches[0];
      const from = start;
      start = null;
      if (!from || !touch || event.touches.length > 0) return;
      const step = swipeStep({
        dx: touch.clientX - from.x,
        dy: touch.clientY - from.y,
        ms: event.timeStamp - from.t,
      });
      if (step === 0 || window.getSelection()?.toString()) return;
      const target = neighbourTab(state.current.paths, state.current.current, step);
      if (target) void navigate(target);
    };
    const onCancel = () => {
      start = null;
    };

    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchend', onEnd, { passive: true });
    document.addEventListener('touchcancel', onCancel, { passive: true });
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', onCancel);
    };
  }, [navigate]);
}
