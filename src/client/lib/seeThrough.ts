// What is not printed of a 3MF project as three.js objects, for the slicing page and the file's 3D preview: a cut-out
// shows through the model in the warning colour, so that nobody takes it for material. Only in the lazy 3D chunks.

import {
  BufferGeometry,
  Color,
  EdgesGeometry,
  Float32BufferAttribute,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
} from 'three';
import type { StageModel } from './project/geometry';

/** The warning colour of either theme (DESIGN.md): what is cut out. */
const CUT_OUT_COLOR = { light: '#A15C00', dark: '#F0B45A' };
/** Finding the edges of what is see-through takes time: beyond so many triangles together it goes without. */
const MAX_EDGE_TRIANGLES = 20_000;

export interface SeeThrough {
  /** The regions that print in another colour, to be painted in it. */
  regions: { colour: number; material: MeshBasicMaterial }[];
  dispose: () => void;
}

/** Adds them to the model's group: drawn over the model, whatever stands before them, as most of a cut-out is inside. */
export function addSeeThrough(to: Object3D, parts: StageModel['seeThrough'], dark: boolean): SeeThrough {
  const own: { dispose: () => void }[] = [];
  const regions: SeeThrough['regions'] = [];
  let edged = 0;
  for (const { colour, positions } of parts) {
    const through = new BufferGeometry();
    through.setAttribute('position', new Float32BufferAttribute(positions, 3));
    const veil = new MeshBasicMaterial({
      color: new Color(dark ? CUT_OUT_COLOR.dark : CUT_OUT_COLOR.light),
      transparent: true,
      opacity: 0.42,
      depthTest: false,
      depthWrite: false,
    });
    const body = new Mesh(through, veil);
    body.renderOrder = 2;
    to.add(body);
    own.push(through, veil);
    if (colour !== null) regions.push({ colour, material: veil });
    if (edged + positions.length / 9 > MAX_EDGE_TRIANGLES) continue;
    edged += positions.length / 9;
    const edges = new EdgesGeometry(through, 30);
    const line = new LineBasicMaterial({ transparent: true, opacity: 0.9, depthTest: false });
    // The same colour object: a region's edges follow its filament.
    line.color = veil.color;
    const outline = new LineSegments(edges, line);
    outline.renderOrder = 3;
    to.add(outline);
    own.push(edges, line);
  }
  return {
    regions,
    dispose: () => {
      for (const entry of own) entry.dispose();
    },
  };
}
