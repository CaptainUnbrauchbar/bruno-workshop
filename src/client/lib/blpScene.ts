// The three.js objects of the layer preview (loaded only with it): every segment of the print as one `LineSegments`
// whose draw range is the layer slider (the layers above the current one are not drawn), the layers below dimmed, and
// the current layer as flat ribbons at its real line width. The data come packed from lib/blp.ts.

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  GLSL3,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  RawShaderMaterial,
  Sphere,
  Vector3,
  type Scene,
} from 'three';
import type { SlicingPreviewHeader } from '../../shared/bridgeSlicing';
import { BLP_KIND_FILAMENT } from '../../shared/slicing';
import {
  BLP_FEATURE_COLORS,
  BLP_MAX_FILAMENTS,
  filamentColors,
  packLines,
  packRibbons,
  showsAllLayers,
  type BlpFile,
  type BlpGroup,
} from './blp';

const VERTEX = /* glsl */ `
precision highp float;
uniform mat4 modelViewMatrix, projectionMatrix;
uniform float xyStep, zStep, currentTop, dimBelow, hideCurrent;
uniform vec3 colors[${BLP_KIND_FILAMENT}];
uniform vec3 filamentColors[${BLP_MAX_FILAMENTS}];
uniform float byFilament;
uniform float shown[${BLP_KIND_FILAMENT}];
in vec4 position; // x, y in xy steps, z in z steps, feature id + 32 * filament (0..15) + 512 * shade (0..63)
out vec3 vColor;
void main() {
  int feature = int(mod(position.w, 32.0));
  int filament = int(mod(floor(position.w / 32.0), ${BLP_MAX_FILAMENTS}.0));
  float shade = 0.55 + 0.45 * floor(position.w / 512.0) / 63.0;
  float isCurrent = step(currentTop - 0.5, position.z);
  float visible = shown[feature] * (1.0 - isCurrent * hideCurrent);
  vec3 c = (byFilament > 0.5 ? filamentColors[filament] : colors[feature]) * shade;
  vColor = mix(c, c * 0.4 + vec3(0.03), dimBelow * (1.0 - isCurrent));
  vec3 p = vec3(position.x * xyStep, position.z * zStep, -position.y * xyStep);
  // A vertex that is not shown goes outside the clip space.
  gl_Position = visible > 0.5 ? projectionMatrix * modelViewMatrix * vec4(p, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`;

const FRAGMENT = /* glsl */ `
precision mediump float;
in vec3 vColor;
out vec4 color;
void main() { color = vec4(vColor, 1.0); }`;

const palette = () =>
  Array.from(
    { length: BLP_KIND_FILAMENT },
    (_, i) => new Color(BLP_FEATURE_COLORS[i] ?? BLP_FEATURE_COLORS[0]),
  );

export interface PreviewObjects {
  /** The box of the print in scene coordinates, for the camera. */
  centre: Vector3;
  radius: number;
  /** The groups the print has segments of: the chips. */
  groups: BlpGroup[];
  /** Several filaments: the paths show their colours instead of the features'. */
  byFilament: boolean;
  /** Shows layers 1 … `layer` (the slider's value) with the groups of `mask` (per feature id, 1 = shown). */
  update: (layer: number, mask: readonly number[]) => void;
  dispose: () => void;
}

/** Adds the print of `file` to `scene`. */
export function addPreview(scene: Scene, file: BlpFile): PreviewObjects {
  const { header } = file;
  const packed = packLines(file);
  const byFilament = packed.filamentsUsed > 1;
  const ofFilament = filamentColors(header).map((color) => new Color(color));
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(packed.vertices, 4));
  const { centre, radius } = boxOf(header);
  // three asks for a bounding sphere; the attribute holds steps, not mm, so it comes from the header.
  geometry.boundingSphere = new Sphere(centre.clone(), radius);
  const material = new RawShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    glslVersion: GLSL3,
    uniforms: {
      xyStep: { value: header.xy_quantum_mm },
      zStep: { value: header.z_quantum_mm },
      currentTop: { value: 1e9 },
      dimBelow: { value: 0 },
      hideCurrent: { value: 0 },
      colors: { value: palette() },
      // The shader's values go to the screen as they are: the spool's colour, not three's linear one.
      filamentColors: { value: ofFilament.map((color) => color.clone().convertLinearToSRGB()) },
      byFilament: { value: byFilament ? 1 : 0 },
      shown: { value: new Array<number>(BLP_KIND_FILAMENT).fill(1) },
    },
  });
  const lines = new LineSegments(geometry, material);
  lines.frustumCulled = false;
  scene.add(lines);

  const ribbonMaterial = new MeshBasicMaterial({ vertexColors: true, side: DoubleSide });
  const colors = palette();
  let ribbon: Mesh | null = null;
  const dropRibbon = () => {
    if (!ribbon) return;
    scene.remove(ribbon);
    ribbon.geometry.dispose();
    ribbon = null;
  };

  const update = (layer: number, mask: readonly number[]) => {
    const count = header.layer_count;
    if (count === 0) {
      geometry.setDrawRange(0, 0);
      return;
    }
    const index = Math.max(0, Math.min(count - 1, layer - 1));
    const all = showsAllLayers(header, layer);
    geometry.setDrawRange(0, packed.layerEnd[index]!);
    material.uniforms.currentTop!.value = header.layers.z[index]!;
    material.uniforms.dimBelow!.value = all ? 0 : 1;
    material.uniforms.hideCurrent!.value = all ? 0 : 1;
    material.uniforms.shown!.value = [...mask];
    dropRibbon();
    if (all) return;
    const { positions, features, filaments } = packRibbons(file, index, mask);
    if (positions.length === 0) return;
    const rgb = new Float32Array(features.length * 3);
    features.forEach((feature, i) => {
      const c = byFilament ? ofFilament[filaments[i]!]! : colors[feature]!;
      rgb[i * 3] = c.r;
      rgb[i * 3 + 1] = c.g;
      rgb[i * 3 + 2] = c.b;
    });
    const ribbonGeometry = new BufferGeometry();
    ribbonGeometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    ribbonGeometry.setAttribute('color', new Float32BufferAttribute(rgb, 3));
    ribbon = new Mesh(ribbonGeometry, ribbonMaterial);
    ribbon.frustumCulled = false;
    scene.add(ribbon);
  };

  const groups = (Object.keys(packed.segmentsByGroup) as BlpGroup[]).filter(
    (group) => packed.segmentsByGroup[group] > 0,
  );

  return {
    centre,
    radius,
    groups,
    byFilament,
    update,
    dispose: () => {
      dropRibbon();
      scene.remove(lines);
      geometry.dispose();
      material.dispose();
      ribbonMaterial.dispose();
    },
  };
}

/** The centre and radius of the header's box, in scene coordinates; the middle of the plate for an empty print. */
export function boxOf(header: SlicingPreviewHeader): { centre: Vector3; radius: number } {
  const [x0 = 0, y0 = 0, z0 = 0, x1 = 0, y1 = 0, z1 = 0] = header.bbox_mm;
  if (x0 === x1 && y0 === y1 && z0 === z1) return { centre: new Vector3(128, 0, -128), radius: 40 };
  return {
    centre: new Vector3((x0 + x1) / 2, (z0 + z1) / 2, -(y0 + y1) / 2),
    radius: Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2,
  };
}
