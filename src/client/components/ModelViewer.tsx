// Interactive 3D view (three.js, loaded only through React.lazy): rotate with one finger, zoom with two.
// Models for 3D printing are Z-up; three.js is Y-up, so the model is rotated about X.

import { useEffect, useRef, useState } from 'react';
import {
  Box3,
  Color,
  DirectionalLight,
  GridHelper,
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
import { loadModel, statsFromObject } from '../lib/three';

export interface ModelViewerProps {
  buffer: ArrayBuffer;
  ext: PreviewExtension;
  /** Colour of the spool (#RRGGBB); otherwise amber like the app. */
  color?: string | null;
  onStats?: (stats: MeshStats | null) => void;
}

const DEFAULT_COLOR = '#f59e0b';

export default function ModelViewer({ buffer, ext, color, onStats }: ModelViewerProps) {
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
      object = loadModel(ext, buffer);
    } catch (err) {
      console.warn('Model not readable', err);
      setError(getT().files.modelUnreadable);
      onStatsRef.current?.(null);
      return;
    }
    onStatsRef.current?.(statsFromObject(object));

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
    const material = new MeshStandardMaterial({
      color: new Color(color ?? DEFAULT_COLOR),
      roughness: 0.6,
      metalness: 0.05,
    });
    object.traverse((child) => {
      if (child instanceof Mesh) {
        // Many STL files contain normals 0,0,0 (then everything would be black): always compute them.
        child.geometry.computeVertexNormals();
        child.material = material;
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
      material.dispose();
      grid.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [buffer, ext, color]);

  if (error) {
    return (
      <p className="muted flex aspect-square items-center justify-center p-6 text-center text-sm">{error}</p>
    );
  }
  return (
    <div
      ref={containerRef}
      className="aspect-square w-full overflow-hidden rounded-2xl bg-stone-100 sm:aspect-[4/3] dark:bg-stone-800"
      role="img"
      aria-label={getT().files.viewerLabel}
    />
  );
}
