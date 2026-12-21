// The zoom of the camera picture in full screen (lib/cameraZoom.ts): the letterboxed picture, the limits of scale
// and offset, the point that stays under the fingers or the pointer, the double tap and the wheel.
import { describe, expect, it } from 'vitest';
import {
  clampView,
  containedRect,
  isZoomed,
  panBy,
  pinchStep,
  toggleZoom,
  wheelFactor,
  zoomAt,
  zoomTransform,
  ZOOM_MAX,
  ZOOM_NONE,
  ZOOM_TAP,
  type Point,
  type ZoomView,
} from '../../../src/client/lib/cameraZoom';

/** A phone upright in full screen with the 16:9 camera: the picture 390 × 219.375 in the middle, black above and
 * below. */
const PHONE = { width: 390, height: 844 };
const VIDEO = { width: 1920, height: 1080 };
/** A desktop screen of the camera's own aspect: no letterbox. */
const SCREEN = { width: 1600, height: 900 };

/** Where a point of the layer shows on the screen. */
const onScreen = (view: ZoomView, p: Point): Point => ({
  x: view.x + view.scale * p.x,
  y: view.y + view.scale * p.y,
});
/** The layer's point under a point of the screen. */
const underneath = (view: ZoomView, q: Point): Point => ({
  x: (q.x - view.x) / view.scale,
  y: (q.y - view.y) / view.scale,
});

describe('the picture in its frame', () => {
  it('is letterboxed in the middle like object-fit: contain', () => {
    const rect = containedRect(PHONE, VIDEO);
    expect(rect.width).toBe(390);
    expect(rect.height).toBeCloseTo(219.375);
    expect(rect.x).toBe(0);
    expect(rect.y).toBeCloseTo((844 - 219.375) / 2);
  });

  it('is the whole frame while the video’s size is unknown', () => {
    expect(containedRect(PHONE, null)).toEqual({ x: 0, y: 0, ...PHONE });
    expect(containedRect(PHONE, { width: 0, height: 0 })).toEqual({ x: 0, y: 0, ...PHONE });
  });
});

describe('the limits', () => {
  it('keeps the scale between 1× and the maximum', () => {
    expect(clampView({ scale: 0.4, x: 50, y: 50 }, SCREEN, VIDEO)).toEqual(ZOOM_NONE);
    expect(clampView({ scale: 9, x: 0, y: 0 }, SCREEN, VIDEO).scale).toBe(ZOOM_MAX);
  });

  it('leaves no gap at the edges of a picture larger than the frame', () => {
    // 2× on the desktop: the picture is 3200 × 1800; the offset may lie between −1600 and 0, −900 and 0.
    expect(clampView({ scale: 2, x: 100, y: 100 }, SCREEN, VIDEO)).toEqual({ scale: 2, x: 0, y: 0 });
    expect(clampView({ scale: 2, x: -5000, y: -5000 }, SCREEN, VIDEO)).toEqual({
      scale: 2,
      x: -1600,
      y: -900,
    });
    expect(clampView({ scale: 2, x: -700, y: -300 }, SCREEN, VIDEO)).toEqual({ scale: 2, x: -700, y: -300 });
  });

  it('keeps a picture that is still lower than the frame in the middle, and fills the width', () => {
    // 2× upright: 780 wide (wider than 390) but 438.75 high (lower than 844).
    const view = clampView({ scale: 2, x: 1000, y: -1000 }, PHONE, VIDEO);
    expect(view.x).toBe(0);
    const picture = containedRect(PHONE, VIDEO);
    const top = onScreen(view, { x: 0, y: picture.y }).y;
    const bottom = onScreen(view, { x: 0, y: picture.y + picture.height }).y;
    expect(top).toBeCloseTo(844 - bottom);
  });

  it('clamps the height too once the picture is higher than the frame', () => {
    // 5× upright: 1096.875 high, more than 844: no black band above or below.
    const picture = containedRect(PHONE, VIDEO);
    for (const y of [-5000, 5000]) {
      const view = clampView({ scale: 5, x: 0, y }, PHONE, VIDEO);
      expect(onScreen(view, { x: 0, y: picture.y }).y).toBeLessThanOrEqual(1e-9);
      expect(onScreen(view, { x: 0, y: picture.y + picture.height }).y).toBeGreaterThanOrEqual(844 - 1e-9);
    }
  });

  it('is the identity at 1×', () => {
    expect(clampView({ scale: 1, x: 40, y: -40 }, PHONE, VIDEO)).toEqual(ZOOM_NONE);
    expect(zoomTransform(clampView({ scale: 1, x: 40, y: -40 }, PHONE, VIDEO))).toBe('');
  });
});

describe('the focal point', () => {
  it('keeps the point under the pointer where it is when zooming', () => {
    const pointer = { x: 1200, y: 300 };
    const before = underneath(ZOOM_NONE, pointer);
    const view = zoomAt(ZOOM_NONE, 2, pointer, SCREEN, VIDEO);
    expect(onScreen(view, before).x).toBeCloseTo(pointer.x);
    expect(onScreen(view, before).y).toBeCloseTo(pointer.y);
  });

  it('gives way to the limits at the edge: zooming at a corner keeps the corner in place', () => {
    const view = zoomAt(ZOOM_NONE, 3, { x: 0, y: 0 }, SCREEN, VIDEO);
    expect(view).toEqual({ scale: 3, x: 0, y: 0 });
  });

  it('keeps the point between the fingers between them while they pinch and move', () => {
    const start = zoomAt(ZOOM_NONE, 2, { x: 800, y: 450 }, SCREEN, VIDEO);
    const from: [Point, Point] = [
      { x: 700, y: 400 },
      { x: 900, y: 500 },
    ];
    const to: [Point, Point] = [
      { x: 620, y: 380 },
      { x: 940, y: 540 },
    ];
    const between = underneath(start, { x: 800, y: 450 });
    const view = pinchStep(start, from, to, SCREEN, VIDEO);
    expect(view.scale).toBeCloseTo(2 * (Math.hypot(320, 160) / Math.hypot(200, 100)));
    expect(onScreen(view, between).x).toBeCloseTo(780);
    expect(onScreen(view, between).y).toBeCloseTo(460);
  });

  it('pans only within the limits', () => {
    const view = zoomAt(ZOOM_NONE, 2, { x: 800, y: 450 }, SCREEN, VIDEO);
    expect(panBy(view, 100, 50, SCREEN, VIDEO)).toEqual({ scale: 2, x: view.x + 100, y: view.y + 50 });
    expect(panBy(view, 10_000, 10_000, SCREEN, VIDEO)).toEqual({ scale: 2, x: 0, y: 0 });
  });
});

describe('the double tap and the wheel', () => {
  it('zooms to the tap zoom at the tapped point from 1×, and back to 1× when zoomed', () => {
    const point = { x: 400, y: 200 };
    const zoomed = toggleZoom(ZOOM_NONE, point, SCREEN, VIDEO);
    expect(zoomed.scale).toBe(ZOOM_TAP);
    expect(onScreen(zoomed, underneath(ZOOM_NONE, point)).x).toBeCloseTo(400);
    expect(isZoomed(zoomed)).toBe(true);
    expect(toggleZoom(zoomed, point, SCREEN, VIDEO)).toEqual(ZOOM_NONE);
  });

  it('zooms in when the wheel turns up, out when it turns down, by about 1.2× a notch', () => {
    expect(wheelFactor(-100, 0)).toBeGreaterThan(1.15);
    expect(wheelFactor(-100, 0)).toBeLessThan(1.25);
    expect(wheelFactor(100, 0)).toBeCloseTo(1 / wheelFactor(-100, 0));
    // Lines (Firefox) count as 16 px.
    expect(wheelFactor(-3, 1)).toBeCloseTo(wheelFactor(-48, 0));
  });

  it('writes the transform only when zoomed in', () => {
    expect(zoomTransform(ZOOM_NONE)).toBe('');
    expect(zoomTransform({ scale: 2, x: -10, y: -20 })).toBe('translate(-10px, -20px) scale(2)');
  });
});
