// The parts the two 3D views of the slicing view share (the model in the set-up step, the layer preview in the check
// step; three.js, loaded only with them): the build plate, the camera that frames a box in the part of the screen the
// sheets leave free, and drawing only when something changed. The scene uses the bed's coordinates in mm, turned for
// three.js, which is Y-up: bed (x, y, z) is scene (x, z, −y).

import {
  BufferGeometry,
  Float32BufferAttribute,
  GridHelper,
  LineBasicMaterial,
  LineSegments,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/** The P2S's plate, in mm. */
export const BED_SIZE_MM = 256;

/** The free part of the view: pixels covered by the header and the controls on top and by the sheet below. */
export interface ViewInsets {
  top: number;
  bottom: number;
}

export function isDarkTheme(): boolean {
  return document.documentElement.classList.contains('dark');
}

/** The plate: a grid every 8 mm and its edge, at the height 0. */
export function addBed(scene: Scene, dark = isDarkTheme()): () => void {
  const grid = new GridHelper(
    BED_SIZE_MM,
    BED_SIZE_MM / 8,
    dark ? 0x3e3e45 : 0xc9c9cc,
    dark ? 0x34343a : 0xdedee0,
  );
  grid.position.set(BED_SIZE_MM / 2, 0, -BED_SIZE_MM / 2);
  scene.add(grid);
  const s = BED_SIZE_MM;
  const edge = new BufferGeometry();
  edge.setAttribute(
    'position',
    new Float32BufferAttribute(
      [0, 0, 0, s, 0, 0, s, 0, 0, s, 0, -s, s, 0, -s, 0, 0, -s, 0, 0, -s, 0, 0, 0],
      3,
    ),
  );
  const edgeMaterial = new LineBasicMaterial({ color: dark ? 0x65656a : 0xacacac });
  const outline = new LineSegments(edge, edgeMaterial);
  scene.add(outline);
  return () => {
    scene.remove(grid, outline);
    grid.dispose();
    edge.dispose();
    edgeMaterial.dispose();
  };
}

export interface View3d {
  renderer: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  controls: OrbitControls;
  /** Asks for one frame; frames are drawn only when asked. */
  invalidate: () => void;
  /** Points the camera at a box (scene coordinates: centre and radius) from the front right, a little above. */
  frame: (centre: Vector3, radius: number) => void;
  /** Looks at this height above the bed from now on; the direction and distance the person chose stay. */
  raise: (height: number) => void;
  setInsets: (insets: ViewInsets) => void;
  dispose: () => void;
}

const FOV = 40;

/** Creates the renderer in `container` (throws without WebGL), with orbit controls and drawing on demand. */
export function createView3d(container: HTMLElement, insets: ViewInsets): View3d {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.domElement.className = 'block size-full touch-none';
  container.appendChild(renderer.domElement);
  const scene = new Scene();
  const camera = new PerspectiveCamera(FOV, 1, 0.5, 4000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = false;
  controls.screenSpacePanning = true;

  let current = insets;
  let width = 0;
  let height = 0;
  let framed: { centre: Vector3; radius: number } | null = null;
  let pending = 0;

  const draw = () => {
    pending = 0;
    if (width > 0 && height > 0) renderer.render(scene, camera);
  };
  const invalidate = () => {
    if (pending === 0) pending = requestAnimationFrame(draw);
  };

  /** Moves the picture so that its centre is the centre of the free part (the sheet covers the bottom). */
  const applyOffset = () => {
    if (width === 0 || height === 0) return;
    const shift = (current.bottom - current.top) / 2;
    camera.setViewOffset(width, height, 0, shift, width, height);
    camera.updateProjectionMatrix();
  };

  const frame = (centre: Vector3, radius: number) => {
    framed = { centre: centre.clone(), radius };
    const free = Math.max(0.25, (height - current.top - current.bottom) / Math.max(height, 1));
    const half = Math.tan(((FOV / 2) * Math.PI) / 180);
    const fit = Math.min(half * free, half * camera.aspect * 0.9);
    const distance = (Math.max(radius, 1) * 1.15) / fit;
    camera.position.copy(centre).add(new Vector3(0.75, 0.62, 1.15).normalize().multiplyScalar(distance));
    controls.target.copy(centre);
    controls.minDistance = Math.max(radius * 0.3, 5);
    controls.maxDistance = distance * 6;
    controls.update();
    invalidate();
  };

  const raise = (height: number) => {
    const by = height - controls.target.y;
    if (framed) framed.centre.y = height;
    controls.target.y += by;
    camera.position.y += by;
    controls.update();
    invalidate();
  };

  const resize = () => {
    width = container.clientWidth;
    height = container.clientHeight;
    if (width === 0 || height === 0) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    applyOffset();
    if (framed) frame(framed.centre, framed.radius);
    invalidate();
  };
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  controls.addEventListener('change', invalidate);

  return {
    renderer,
    scene,
    camera,
    controls,
    invalidate,
    frame,
    raise,
    setInsets: (next) => {
      if (next.top === current.top && next.bottom === current.bottom) return;
      current = next;
      applyOffset();
      if (framed) frame(framed.centre, framed.radius);
      invalidate();
    },
    dispose: () => {
      if (pending !== 0) cancelAnimationFrame(pending);
      observer.disconnect();
      controls.removeEventListener('change', invalidate);
      controls.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
