// three.js part of the 3D preview. Only loaded by dynamic import (own chunk) so that three.js is not in the
// main bundle.

import { BufferGeometry, Group, Mesh, type Object3D, Vector3 } from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { statsFromTriangles, type MeshStats, type PreviewExtension } from './model';

/** Reads a model into a three.js group (geometry without material; the viewer sets that). */
export function loadModel(ext: PreviewExtension, buffer: ArrayBuffer): Object3D {
  if (ext === 'stl') {
    const group = new Group();
    group.add(new Mesh(new STLLoader().parse(buffer)));
    return group;
  }
  if (ext === 'obj') return new OBJLoader().parse(new TextDecoder().decode(buffer));
  return new ThreeMFLoader().parse(buffer);
}

/** All triangles in world coordinates (for volume and dimensions, e.g. for 3MF with transformations). */
export function trianglePositions(object: Object3D): Float32Array {
  object.updateMatrixWorld(true);
  const chunks: Float32Array[] = [];
  const v = new Vector3();
  object.traverse((child) => {
    if (!(child instanceof Mesh) || !(child.geometry instanceof BufferGeometry)) return;
    const geometry = child.geometry.index ? child.geometry.toNonIndexed() : child.geometry;
    const position = geometry.getAttribute('position');
    if (!position) return;
    const out = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(child.matrixWorld);
      out[i * 3] = v.x;
      out[i * 3 + 1] = v.y;
      out[i * 3 + 2] = v.z;
    }
    chunks.push(out);
    if (geometry !== child.geometry) geometry.dispose();
  });
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const all = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.length;
  }
  return all;
}

export function statsFromObject(object: Object3D): MeshStats | null {
  return statsFromTriangles(trianglePositions(object));
}

/** Evaluate 3MF (STL/OBJ work without three.js, see lib/model.ts). */
export function analyze3mf(buffer: ArrayBuffer): MeshStats | null {
  try {
    return statsFromObject(loadModel('3mf', buffer));
  } catch {
    return null;
  }
}
