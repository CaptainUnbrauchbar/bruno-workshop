// The model in the set-up step of the slicing view (AP-61), loaded only through React.lazy with three.js: the STL or
// the plate of a 3MF project as the bridge will place it – turned as chosen, set down on the bed and centred – filling
// the view behind the page's header and sheet, each colour of a project in the colour of its filament. A cut-out shows
// through the model in the warning colour, so that nobody takes it for material. A ring shows the axis the turn tools
// turn about; in face mode a tap picks a flat face (lib/slicingFaces.ts), which is drawn in the accent's colour.

import { useEffect, useRef, useState } from 'react';
import {
  BufferGeometry,
  Color,
  DirectionalLight,
  EdgesGeometry,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineLoop,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Raycaster,
  Vector2,
  Vector3,
} from 'three';
import { useT } from '../../i18n';
import {
  addBed,
  BED_SIZE_MM,
  createView3d,
  isDarkTheme,
  type View3d,
  type ViewInsets,
} from '../../lib/bed3d';
import type { StageModel } from '../../lib/project/geometry';
import type { Axis, Quat } from '../../lib/slicing';
import type { FaceIndex } from '../../lib/slicingFaces';

export interface SlicingStageProps {
  /** What is printed, what is cut out of it, and the colours of a project (its own frame, Z up). */
  model: StageModel;
  /** The filament's colour (#RRGGBB) by the project's colour, 1 for an STL; otherwise the app's amber. */
  colors: Readonly<Record<number, string | null>>;
  turn: Quat;
  /** The axis of the turn tools (a ring about it); `null`: none. */
  axis: Axis | null;
  faceMode: boolean;
  faces: FaceIndex | null;
  selectedFace: number | null;
  onPickTriangle: (triangle: number) => void;
  /** The model is being sliced: drawn darker. */
  dim: boolean;
  insets: ViewInsets;
}

const DEFAULT_COLOR = '#f59e0b';
const FACE_COLOR = '#3FA58F';
const RING_COLOR = '#26A69A';
/** The warning colour of either theme (DESIGN.md): what is cut out. */
const CUT_OUT_COLOR = { light: '#A15C00', dark: '#F0B45A' };
/** Finding the edges of what is see-through takes time: beyond so many triangles together it goes without. */
const MAX_EDGE_TRIANGLES = 20_000;
/** A tap moves less than this, in pixels; more is a turn of the camera. */
const TAP_SLOP = 6;

interface Scene3d {
  view: View3d;
  model: Group;
  /** One per range of `StageModel.colours`. */
  materials: MeshStandardMaterial[];
  /** The regions that print in another colour. */
  regions: { colour: number; material: MeshBasicMaterial }[];
  mesh: Mesh;
  ring: LineLoop;
  ringMaterial: LineBasicMaterial;
  face: Mesh;
  faceMaterial: MeshStandardMaterial;
  /** The radius of the model's bounding sphere (the same however it is turned). */
  radius: number;
  dispose: () => void;
}

export default function SlicingStage(props: SlicingStageProps) {
  const t = useT();
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<Scene3d | null>(null);
  const [error, setError] = useState<string | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const [ready, setReady] = useState(0);
  /** The height of the model the view looks at. */
  const seenHeight = useRef<number | null>(null);

  // The scene, once per model.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let view: View3d;
    try {
      view = createView3d(container, propsRef.current.insets);
    } catch {
      setError(t.slicing.preview.noWebgl);
      return;
    }
    const dark = isDarkTheme();
    const removeBed = addBed(view.scene, dark);
    view.scene.add(new HemisphereLight(0xffffff, dark ? 0x1c1c20 : 0xd6d6d9, 1.5));
    const light = new DirectionalLight(0xffffff, 1.7);
    light.position.set(1, 2, 3);
    view.camera.add(light);
    view.scene.add(view.camera);

    // Bed (x, y, z) → scene (x, z, −y): the group turns the bed's frame into three's, Y up.
    const bed = new Group();
    bed.rotation.x = -Math.PI / 2;
    view.scene.add(bed);
    const model = new Group();
    bed.add(model);
    const { positions, colours, seeThrough } = propsRef.current.model;

    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    // Not indexed: the normals come out flat per triangle, whatever the file says.
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    const materials = colours.map(({ start, count }, index) => {
      geometry.addGroup(start * 3, count * 3, index);
      return new MeshStandardMaterial({ roughness: 0.6, metalness: 0.05 });
    });
    const mesh = new Mesh(geometry, materials);
    model.add(mesh);

    // Drawn over the model, whatever stands before it: most of a cut-out lies inside.
    const extras: { dispose: () => void }[] = [];
    const regions: Scene3d['regions'] = [];
    let edged = 0;
    for (const { colour, positions: own } of seeThrough) {
      const through = new BufferGeometry();
      through.setAttribute('position', new Float32BufferAttribute(own, 3));
      const veil = new MeshBasicMaterial({
        color: new Color(dark ? CUT_OUT_COLOR.dark : CUT_OUT_COLOR.light),
        transparent: true,
        opacity: 0.42,
        depthTest: false,
        depthWrite: false,
      });
      const body = new Mesh(through, veil);
      body.renderOrder = 2;
      model.add(body);
      extras.push(through, veil);
      if (colour !== null) regions.push({ colour, material: veil });
      if (edged + own.length / 9 > MAX_EDGE_TRIANGLES) continue;
      edged += own.length / 9;
      const edges = new EdgesGeometry(through, 30);
      const line = new LineBasicMaterial({ transparent: true, opacity: 0.9, depthTest: false });
      // The same colour object: a region's edges follow its filament.
      line.color = veil.color;
      const outline = new LineSegments(edges, line);
      outline.renderOrder = 3;
      model.add(outline);
      extras.push(edges, line);
    }

    const faceMaterial = new MeshStandardMaterial({
      color: new Color(FACE_COLOR),
      roughness: 0.7,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const face = new Mesh(new BufferGeometry(), faceMaterial);
    face.visible = false;
    model.add(face);

    const radius = Math.max(geometry.boundingSphere?.radius ?? 20, 2);
    const ringMaterial = new LineBasicMaterial({ color: new Color(RING_COLOR) });
    const circle: number[] = [];
    for (let i = 0; i < 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      circle.push(Math.cos(a), Math.sin(a), 0);
    }
    const ringGeometry = new BufferGeometry();
    ringGeometry.setAttribute('position', new Float32BufferAttribute(circle, 3));
    const ring = new LineLoop(ringGeometry, ringMaterial);
    ring.visible = false;
    bed.add(ring);

    view.frame(new Vector3(BED_SIZE_MM / 2, radius, -BED_SIZE_MM / 2), radius);

    // A tap (not a drag) in face mode picks the triangle under the finger.
    const raycaster = new Raycaster();
    let down: { x: number; y: number } | null = null;
    const canvas = view.renderer.domElement;
    const onDown = (event: PointerEvent) => {
      down = { x: event.clientX, y: event.clientY };
    };
    const onUp = (event: PointerEvent) => {
      const start = down;
      down = null;
      if (!start || !propsRef.current.faceMode) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > TAP_SLOP) return;
      const rect = canvas.getBoundingClientRect();
      const pointer = new Vector2(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(pointer, view.camera);
      const hit = raycaster.intersectObject(mesh, false)[0];
      if (hit && hit.faceIndex !== undefined && hit.faceIndex !== null) {
        propsRef.current.onPickTriangle(hit.faceIndex);
      }
    };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointerup', onUp);

    sceneRef.current = {
      view,
      model,
      materials,
      regions,
      mesh,
      ring,
      ringMaterial,
      face,
      faceMaterial,
      radius,
      dispose: () => {
        canvas.removeEventListener('pointerdown', onDown);
        canvas.removeEventListener('pointerup', onUp);
        geometry.dispose();
        for (const own of [...materials, ...extras]) own.dispose();
        face.geometry.dispose();
        faceMaterial.dispose();
        ringGeometry.dispose();
        ringMaterial.dispose();
        removeBed();
        view.dispose();
      },
    };
    seenHeight.current = null;
    setReady((n) => n + 1);
    return () => {
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
    // Only a new model builds a new scene; the texts only matter for an error.
  }, [props.model]);

  // The turn: set down on the bed and centred, as the bridge does; the view follows the model's height.
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const { model, ring, radius, view } = scene;
    model.quaternion.set(props.turn[0], props.turn[1], props.turn[2], props.turn[3]);
    model.position.set(0, 0, 0);
    model.updateMatrix();
    const { positions } = props.model;
    const v = new Vector3();
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      v.set(positions[i]!, positions[i + 1]!, positions[i + 2]!).applyQuaternion(model.quaternion);
      if (v.x < minX) minX = v.x;
      if (v.x > maxX) maxX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
      if (v.z < minZ) minZ = v.z;
      if (v.z > maxZ) maxZ = v.z;
    }
    if (!Number.isFinite(minX)) return;
    const half = BED_SIZE_MM / 2;
    model.position.set(half - (minX + maxX) / 2, half - (minY + maxY) / 2, -minZ);
    const height = maxZ - minZ;
    ring.position.set(half, half, height / 2);
    ring.scale.setScalar(radius * 1.08);
    // Only when it changed: a person may have moved the view meanwhile.
    if (seenHeight.current !== height) view.raise(height / 2);
    seenHeight.current = height;
  }, [props.turn, props.model, ready]);

  // The ring about the axis of the turn tools.
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const { ring, view } = scene;
    ring.visible = props.axis !== null && !props.faceMode && !props.dim;
    // The circle lies in the XY plane: turned so that its normal is the axis.
    ring.rotation.set(props.axis === 'y' ? Math.PI / 2 : 0, props.axis === 'x' ? Math.PI / 2 : 0, 0);
    view.invalidate();
  }, [props.axis, props.faceMode, props.dim, ready]);

  // The colours, darker while the model is sliced.
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const paint = (material: { color: Color }, colour: number) => {
      material.color.set(props.colors[colour] ?? DEFAULT_COLOR);
      if (props.dim) material.color.multiplyScalar(0.5);
    };
    props.model.colours.forEach(({ colour }, index) => paint(scene.materials[index]!, colour));
    for (const { colour, material } of scene.regions) paint(material, colour);
    scene.view.invalidate();
  }, [props.colors, props.model, props.dim, ready]);

  // The picked face.
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const { face, view } = scene;
    const picked = props.selectedFace !== null ? props.faces?.face(props.selectedFace) : undefined;
    face.geometry.dispose();
    if (!props.faceMode || !picked) {
      face.geometry = new BufferGeometry();
      face.visible = false;
    } else {
      const out = new Float32Array(picked.triangles.length * 9);
      picked.triangles.forEach((tri, i) => {
        out.set(props.model.positions.subarray(tri * 9, tri * 9 + 9), i * 9);
      });
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new Float32BufferAttribute(out, 3));
      geometry.computeVertexNormals();
      face.geometry = geometry;
      face.visible = true;
    }
    view.invalidate();
  }, [props.selectedFace, props.faces, props.faceMode, props.model, ready]);

  useEffect(() => {
    sceneRef.current?.view.setInsets(props.insets);
  }, [props.insets]);

  return (
    <div className="absolute inset-0">
      <div
        ref={containerRef}
        className={props.faceMode ? 'absolute inset-0 cursor-crosshair' : 'absolute inset-0'}
        role="img"
        aria-label={t.slicing.stage.label}
      />
      {error && (
        <p className="muted absolute inset-x-6 text-center text-sm" style={{ top: props.insets.top + 40 }}>
          {error}
        </p>
      )}
    </div>
  );
}
