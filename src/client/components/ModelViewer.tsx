// Interactive 3D view (three.js, loaded only through React.lazy): rotate with one finger, zoom with two. An STL or OBJ
// is read here; of a 3MF project the triangles of a plate come from its reader (lib/project), with what is cut out of it.
// Models for 3D printing are Z-up; three.js is Y-up, so the model is rotated about X.

import { useEffect, useRef, useState } from 'react';
import {
  Box3,
  BufferGeometry,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  GridHelper,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  Sphere,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { getT } from '../i18n';
import type { MeshStats, PreviewExtension } from '../lib/model';
import type { ProjectFilament, StageModel } from '../lib/project';
import { addSeeThrough, type SeeThrough } from '../lib/seeThrough';
import { loadModel, statsFromObject } from '../lib/three';
import { CutOutNote } from './slicing/ProjectSetup';

export type ViewerModel =
  | { buffer: ArrayBuffer; ext: Exclude<PreviewExtension, '3mf'> }
  /** A plate of a 3MF project; its figures are known by then. */
  | { stage: StageModel; filaments: readonly ProjectFilament[] };

export interface ModelViewerProps {
  model: ViewerModel;
  /** Colour of the spool (#RRGGBB); otherwise a project has its own, and all else is amber like the app. */
  color?: string | null;
  /** The figures of an STL or OBJ, computed here. */
  onStats?: (stats: MeshStats | null) => void;
}

const DEFAULT_COLOR = '#f59e0b';

/** What is printed on a plate: a material for each of its colours. */
function plateObject({ positions, colours }: StageModel): Group {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  colours.forEach(({ start, count }, index) => geometry.addGroup(start * 3, count * 3, index));
  const group = new Group();
  group.add(new Mesh(geometry));
  return group;
}

export default function ModelViewer({ model, color, onStats }: ModelViewerProps) {
  const stage = 'stage' in model ? model.stage : null;
  const containerRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  // onStats is not a dependency: a new callback must not rebuild the scene.
  const onStatsRef = useRef(onStats);
  onStatsRef.current = onStats;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let object;
    try {
      object = 'stage' in model ? plateObject(model.stage) : loadModel(model.ext, model.buffer);
    } catch (err) {
      console.warn('Model not readable', err);
      setError(getT().files.modelUnreadable);
      onStatsRef.current?.(null);
      return;
    }
    if (!('stage' in model)) onStatsRef.current?.(statsFromObject(object));

    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setError(getT().files.noWebgl);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.domElement.className = 'block size-full touch-none';
    container.appendChild(renderer.domElement);

    const scene = new Scene();
    const filaments = 'stage' in model ? model.filaments : [];
    /** The look of a colour of the project (1 is the first); an STL has only one. */
    const colorOf = (colour: number) => new Color(color ?? filaments[colour - 1]?.color ?? DEFAULT_COLOR);
    const materials = ('stage' in model ? model.stage.colours : [{ colour: 1 }]).map(
      ({ colour }) => new MeshStandardMaterial({ color: colorOf(colour), roughness: 0.6, metalness: 0.05 }),
    );
    object.traverse((child) => {
      if (child instanceof Mesh) {
        // Many STL files contain normals 0,0,0 (then everything would be black): always compute them.
        child.geometry.computeVertexNormals();
        child.material = 'stage' in model ? materials : materials[0]!;
      }
    });

    // Z-up → Y-up, put it on the plate and centre it.
    object.rotation.x = -Math.PI / 2;
    object.updateMatrixWorld(true);
    const box = new Box3().setFromObject(object);
    const center = box.getCenter(new Vector3());
    object.position.set(-center.x, -box.min.y, -center.z);
    scene.add(object);

    const size = box.getSize(new Vector3());
    const sphere = box.getBoundingSphere(new Sphere());
    const radius = Math.max(sphere.radius, 1);
    const dark = document.documentElement.classList.contains('dark');
    // After the box: what is cut out may reach beyond the model, which stands on the plate all the same. A region that
    // only prints in another colour is not drawn where all of it is shown in the chosen one.
    let through: SeeThrough | null = null;
    if ('stage' in model) {
      const shown = model.stage.seeThrough.filter(({ colour }) => colour === null || !color);
      through = addSeeThrough(object, shown, dark);
      for (const region of through.regions) region.material.color.copy(colorOf(region.colour));
    }
    const gridSize = Math.ceil((Math.max(size.x, size.z) * 1.6) / 10) * 10 || 10;
    const grid = new GridHelper(
      gridSize,
      gridSize / 10,
      dark ? 0x57534e : 0xa8a29e,
      dark ? 0x292524 : 0xe7e5e4,
    );
    scene.add(grid);

    scene.add(new HemisphereLight(0xffffff, dark ? 0x1c1917 : 0xd6d3d1, 1.6));
    const camera = new PerspectiveCamera(40, 1, radius / 100, radius * 100);
    const light = new DirectionalLight(0xffffff, 1.8);
    light.position.set(1, 2, 3);
    camera.add(light);
    scene.add(camera);
    camera.position.set(radius * 1.6, radius * 1.3 + size.y / 2, radius * 2.2);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, size.y / 2, 0);
    controls.enableDamping = true;
    controls.minDistance = radius * 0.5;
    controls.maxDistance = radius * 10;
    controls.update();

    const resize = () => {
      const { clientWidth: w, clientHeight: h } = container;
      if (w === 0 || h === 0) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);

    renderer.setAnimationLoop(() => {
      controls.update();
      renderer.render(scene, camera);
    });

    return () => {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      controls.dispose();
      object.traverse((child) => {
        if (child instanceof Mesh) child.geometry.dispose();
      });
      for (const material of materials) material.dispose();
      through?.dispose();
      grid.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [model, color]);

  if (error) {
    return (
      <p className="muted flex aspect-square items-center justify-center p-6 text-center text-sm">{error}</p>
    );
  }
  return (
    <div className="relative">
      <div
        ref={containerRef}
        className="aspect-square w-full overflow-hidden rounded-2xl bg-stone-100 sm:aspect-[4/3] dark:bg-stone-800"
        role="img"
        aria-label={getT().files.viewerLabel}
      />
      <CutOutNote stage={stage} top={4} />
    </div>
  );
}
