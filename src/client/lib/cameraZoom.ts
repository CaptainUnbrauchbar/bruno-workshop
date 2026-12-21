// The zoom of the camera picture in full screen (components/printer/useCameraZoom.ts applies it), decided without the
// DOM so that it is testable in Node. The picture is the frame's content layer, scaled from its top left corner and
// moved: a point `p` of the layer shows at `offset + scale × p`. The video in it keeps its aspect ratio
// (`object-fit: contain`), so the clamping works on the picture's own rectangle, not on the layer: zoomed in, the
// picture never leaves an empty gap at an edge it can fill, and along an axis where it is still smaller than the
// frame it stays centred.

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

interface Rect extends Point, Size {}

/** The layer's transform: `translate(x, y) scale(scale)` from its top left corner. */
export interface ZoomView extends Point {
  scale: number;
}

export const ZOOM_MIN = 1;
export const ZOOM_MAX = 5;
/** Where a double tap zooms to from 1×. */
export const ZOOM_TAP = 2.5;
/** One step of the keyboard (+ and −). */
export const ZOOM_STEP = 1.25;
export const ZOOM_NONE: ZoomView = { scale: 1, x: 0, y: 0 };

/** The picture's rectangle in a box under `object-fit: contain`; the whole box while its size is unknown. */
export function containedRect(box: Size, media: Size | null): Rect {
  if (!media || media.width <= 0 || media.height <= 0) return { x: 0, y: 0, ...box };
  const fit = Math.min(box.width / media.width, box.height / media.height);
  const width = media.width * fit;
  const height = media.height * fit;
  return { x: (box.width - width) / 2, y: (box.height - height) / 2, width, height };
}

const clampScale = (scale: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale));

/** The offset along one axis: the picture covers the frame where it can, else it sits in the middle. */
function clampAxis(offset: number, scale: number, start: number, length: number, box: number): number {
  const scaled = scale * length;
  const clamped =
    scaled <= box
      ? (box - scaled) / 2 - scale * start
      : Math.min(-scale * start, Math.max(box - scale * (start + length), offset));
  return clamped + 0; // never −0
}

/** The view within its limits: the scale between 1× and the maximum, the picture without gaps at the edges. */
export function clampView(view: ZoomView, box: Size, media: Size | null): ZoomView {
  const picture = containedRect(box, media);
  const scale = clampScale(view.scale);
  return {
    scale,
    x: clampAxis(view.x, scale, picture.x, picture.width, box.width),
    y: clampAxis(view.y, scale, picture.y, picture.height, box.height),
  };
}

/** Zooms to `scale` and keeps the point of the picture under `focal` (frame coordinates) where it is. */
export function zoomAt(view: ZoomView, scale: number, focal: Point, box: Size, media: Size | null): ZoomView {
  const next = clampScale(scale);
  const ratio = next / view.scale;
  return clampView(
    { scale: next, x: focal.x - (focal.x - view.x) * ratio, y: focal.y - (focal.y - view.y) * ratio },
    box,
    media,
  );
}

/** Moves the picture by a finger's or the pointer's way. */
export function panBy(view: ZoomView, dx: number, dy: number, box: Size, media: Size | null): ZoomView {
  return clampView({ ...view, x: view.x + dx, y: view.y + dy }, box, media);
}

/**
 * One step of a two-finger pinch: the picture follows the fingers' middle and scales with their distance, so the
 * point between the fingers stays between them.
 */
export function pinchStep(
  view: ZoomView,
  before: readonly [Point, Point],
  after: readonly [Point, Point],
  box: Size,
  media: Size | null,
): ZoomView {
  const middle = (pair: readonly [Point, Point]): Point => ({
    x: (pair[0].x + pair[1].x) / 2,
    y: (pair[0].y + pair[1].y) / 2,
  });
  const distance = (pair: readonly [Point, Point]) =>
    Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y);
  const from = middle(before);
  const to = middle(after);
  const ratio = distance(before) > 0 ? distance(after) / distance(before) : 1;
  const moved = { ...view, x: view.x + to.x - from.x, y: view.y + to.y - from.y };
  return zoomAt(moved, view.scale * ratio, to, box, media);
}

/** A double tap: zoomed in it goes back to 1×, at 1× it zooms to `ZOOM_TAP` at the tapped point. */
export function toggleZoom(view: ZoomView, point: Point, box: Size, media: Size | null): ZoomView {
  return view.scale > ZOOM_MIN ? clampView(ZOOM_NONE, box, media) : zoomAt(view, ZOOM_TAP, point, box, media);
}

/** The factor of one wheel event (`deltaMode` 1 counts lines, 2 pages): a notch of a mouse wheel is about 1.2×. */
export function wheelFactor(deltaY: number, deltaMode: number): number {
  const pixels = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.exp(-pixels * 0.0018);
}

export const isZoomed = (view: ZoomView) => view.scale > ZOOM_MIN + 1e-3;

export const zoomTransform = (view: ZoomView) =>
  isZoomed(view) ? `translate(${view.x}px, ${view.y}px) scale(${view.scale})` : '';
