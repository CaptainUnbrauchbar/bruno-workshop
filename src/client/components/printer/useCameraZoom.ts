// Pinch, pan and double tap for the camera picture, only while the frame fills the screen (PrinterCamera.tsx). Own
// pointer events rather than a library: the clamping must know the letterboxed picture (lib/cameraZoom.ts, tested in
// Node), and the double tap, the reset when full screen ends and the keys are glue that a library would need as well.
// The transform goes to the content layer the frame owns (the player's host), never to the player or its <video>,
// which a reconnect replaces; the chip and the buttons are beside it and stay as they are. Outside full screen
// nothing listens and the page scrolls over the frame as before.

import { useEffect, useState, type RefObject } from 'react';
import {
  isZoomed,
  panBy,
  pinchStep,
  toggleZoom,
  wheelFactor,
  zoomAt,
  zoomTransform,
  clampView,
  ZOOM_NONE,
  ZOOM_STEP,
  type Point,
  type Size,
  type ZoomView,
} from '../../lib/cameraZoom';

/** Two taps within this time and distance are a double tap; a tap moves less than `TAP_SLOP`. */
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_DISTANCE = 32;
const TAP_SLOP = 10;

const two = (points: (Point | undefined)[]): [Point, Point] | null => {
  const [first, second] = points;
  return first && second ? [first, second] : null;
};

/**
 * Zooms `layer` inside `frame` while `active`; returns whether the picture is zoomed in (for the cursor). The view
 * goes back to 1× when `active` ends.
 */
export function useCameraZoom(
  frame: RefObject<HTMLElement | null>,
  layer: RefObject<HTMLElement | null>,
  active: boolean,
): boolean {
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    const box = frame.current;
    const content = layer.current;
    if (!active || !box || !content) return;
    let view: ZoomView = ZOOM_NONE;

    const size = (): Size => {
      const rect = box.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    };
    // The picture's own size, for the letterbox; unknown before the first frame.
    const media = (): Size | null => {
      const video = content.querySelector('video');
      return video && video.videoWidth > 0 ? { width: video.videoWidth, height: video.videoHeight } : null;
    };
    const local = (event: { clientX: number; clientY: number }): Point => {
      const rect = box.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    /** `ease`: a jump (double tap, keys) glides, unless reduced motion is asked for (index.css). */
    const show = (next: ZoomView, ease = false) => {
      view = next;
      content.toggleAttribute('data-ease', ease);
      content.style.transform = zoomTransform(view);
      setZoomed(isZoomed(view));
    };

    const pointers = new Map<number, Point>();
    let tap: { id: number; start: Point; time: number; moved: boolean } | null = null;
    let lastTap: { point: Point; time: number } | null = null;
    // A browser may follow a double tap with a dblclick as well: only the mouse's counts.
    let lastPointerType = '';

    const onDown = (event: PointerEvent) => {
      lastPointerType = event.pointerType;
      if (event.target instanceof Element && event.target.closest('button')) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      try {
        // The moves keep coming when a finger or the pointer leaves the frame.
        box.setPointerCapture(event.pointerId);
      } catch {
        // A pointer the browser no longer knows (a synthetic one): the frame's own moves still arrive.
      }
      const point = local(event);
      pointers.set(event.pointerId, point);
      tap =
        pointers.size === 1
          ? { id: event.pointerId, start: point, time: event.timeStamp, moved: false }
          : null;
      content.removeAttribute('data-ease');
      if (event.pointerType === 'mouse') event.preventDefault();
    };

    const onMove = (event: PointerEvent) => {
      const before = pointers.get(event.pointerId);
      if (!before) return;
      const point = local(event);
      if (tap && Math.hypot(point.x - tap.start.x, point.y - tap.start.y) > TAP_SLOP) tap.moved = true;
      if (pointers.size >= 2) {
        // The first two fingers pinch; a third is ignored.
        const ids = [...pointers.keys()].slice(0, 2);
        const pair = () => two(ids.map((id) => pointers.get(id)));
        const from = pair();
        pointers.set(event.pointerId, point);
        const to = pair();
        if (from && to && ids.includes(event.pointerId)) show(pinchStep(view, from, to, size(), media()));
        return;
      }
      if (isZoomed(view)) show(panBy(view, point.x - before.x, point.y - before.y, size(), media()));
      pointers.set(event.pointerId, point);
    };

    const onUp = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId)) return;
      const ended = tap;
      tap = null;
      // Double tap by touch or pen; the mouse has its own double click.
      if (!ended || ended.id !== event.pointerId || ended.moved || event.pointerType === 'mouse') return;
      if (event.type === 'pointercancel' || event.timeStamp - ended.time > DOUBLE_TAP_MS) return;
      const point = ended.start;
      if (
        lastTap &&
        event.timeStamp - lastTap.time <= DOUBLE_TAP_MS &&
        Math.hypot(point.x - lastTap.point.x, point.y - lastTap.point.y) <= DOUBLE_TAP_DISTANCE
      ) {
        lastTap = null;
        show(toggleZoom(view, point, size(), media()), true);
      } else {
        lastTap = { point, time: event.timeStamp };
      }
    };

    const onDoubleClick = (event: MouseEvent) => {
      if (lastPointerType !== 'mouse') return;
      if (event.target instanceof Element && event.target.closest('button')) return;
      show(toggleZoom(view, local(event), size(), media()), true);
    };

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      content.removeAttribute('data-ease');
      show(
        zoomAt(view, view.scale * wheelFactor(event.deltaY, event.deltaMode), local(event), size(), media()),
      );
    };

    // + and − zoom at the middle, 0 goes back to 1×.
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const { width, height } = size();
      const middle = { x: width / 2, y: height / 2 };
      if (event.key === '+' || event.key === '=')
        show(zoomAt(view, view.scale * ZOOM_STEP, middle, size(), media()), true);
      else if (event.key === '-') show(zoomAt(view, view.scale / ZOOM_STEP, middle, size(), media()), true);
      else if (event.key === '0') show(clampView(ZOOM_NONE, size(), media()), true);
      else return;
      event.preventDefault();
    };

    // Turning the phone changes the frame: the view stays within its limits.
    const onResize = () => show(clampView(view, size(), media()));

    // iOS's own pinch (gesture events, outside pointer events) would zoom the page in a browser tab.
    const stopGesture = (event: Event) => event.preventDefault();

    box.addEventListener('gesturestart', stopGesture, { passive: false });
    box.addEventListener('gesturechange', stopGesture, { passive: false });
    box.addEventListener('pointerdown', onDown);
    box.addEventListener('pointermove', onMove);
    box.addEventListener('pointerup', onUp);
    box.addEventListener('pointercancel', onUp);
    box.addEventListener('dblclick', onDoubleClick);
    box.addEventListener('wheel', onWheel, { passive: false });
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      box.removeEventListener('gesturestart', stopGesture);
      box.removeEventListener('gesturechange', stopGesture);
      box.removeEventListener('pointerdown', onDown);
      box.removeEventListener('pointermove', onMove);
      box.removeEventListener('pointerup', onUp);
      box.removeEventListener('pointercancel', onUp);
      box.removeEventListener('dblclick', onDoubleClick);
      box.removeEventListener('wheel', onWheel);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      // Leaving full screen: back to 1× at once (the frame changes its size in the same moment).
      content.removeAttribute('data-ease');
      content.style.transform = '';
      setZoomed(false);
    };
  }, [active, frame, layer]);

  return zoomed;
}
