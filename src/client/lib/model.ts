// 3D-Modelle ohne three.js auswerten: STL (binär/ASCII) und OBJ zu Dreiecken, daraus Volumen und Maße.
// Dient der Filament-Schätzung beim Hochladen. DOM-frei (testbar in Node). 3MF braucht three.js (lib/three.ts).

import { LOCALES, type Language } from '../../shared/i18n/core';

export interface MeshStats {
  /** Volumen des geschlossenen Körpers in cm³ (massiv). */
  volumeCm3: number;
  /** Abmessungen X × Y × Z in mm. */
  sizeMm: [number, number, number];
  triangles: number;
}

/** Endungen, die die App in 3D anzeigen kann (STEP nicht: das braucht einen CAD-Kern). */
export const PREVIEW_EXTENSIONS = ['stl', '3mf', 'obj'] as const;
export type PreviewExtension = (typeof PREVIEW_EXTENSIONS)[number];

export function previewExtension(name: string): PreviewExtension | null {
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
  return (PREVIEW_EXTENSIONS as readonly string[]).includes(ext) ? (ext as PreviewExtension) : null;
}

/**
 * Volumen (Summe der vorzeichenbehafteten Tetraeder zum Ursprung) und Bounding Box aus Dreiecken.
 * `positions`: je Dreieck 9 Zahlen (x, y, z der drei Ecken), Einheit mm. `null` bei leerem Modell.
 */
export function statsFromTriangles(positions: ArrayLike<number>): MeshStats | null {
  const count = Math.floor(positions.length / 9);
  if (count === 0) return null;
  let volume = 0;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t < count; t++) {
    const o = t * 9;
    const ax = positions[o] ?? 0,
      ay = positions[o + 1] ?? 0,
      az = positions[o + 2] ?? 0;
    const bx = positions[o + 3] ?? 0,
      by = positions[o + 4] ?? 0,
      bz = positions[o + 5] ?? 0;
    const cx = positions[o + 6] ?? 0,
      cy = positions[o + 7] ?? 0,
      cz = positions[o + 8] ?? 0;
    volume += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    for (const [x, y, z] of [
      [ax, ay, az],
      [bx, by, bz],
      [cx, cy, cz],
    ] as const) {
      if (x < min[0]!) min[0] = x;
      if (y < min[1]!) min[1] = y;
      if (z < min[2]!) min[2] = z;
      if (x > max[0]!) max[0] = x;
      if (y > max[1]!) max[1] = y;
      if (z > max[2]!) max[2] = z;
    }
  }
  if (!Number.isFinite(volume) || !Number.isFinite(min[0]!)) return null;
  return {
    volumeCm3: Math.abs(volume) / 6 / 1000,
    sizeMm: [max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!],
    triangles: count,
  };
}

/** Binäre STL: 80 Byte Kopf, Anzahl Dreiecke (uint32), je Dreieck 50 Byte. */
function isBinaryStl(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 84) return false;
  const count = new DataView(buffer).getUint32(80, true);
  return 84 + count * 50 === buffer.byteLength;
}

export function parseStl(buffer: ArrayBuffer): Float32Array {
  if (isBinaryStl(buffer)) {
    const view = new DataView(buffer);
    const count = view.getUint32(80, true);
    const out = new Float32Array(count * 9);
    for (let t = 0; t < count; t++) {
      const base = 84 + t * 50 + 12; // Normale überspringen
      for (let i = 0; i < 9; i++) out[t * 9 + i] = view.getFloat32(base + i * 4, true);
    }
    return out;
  }
  const text = new TextDecoder().decode(buffer);
  const values: number[] = [];
  const vertex = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
  for (let m = vertex.exec(text); m; m = vertex.exec(text)) {
    values.push(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  // Nur vollständige Dreiecke
  return new Float32Array(values.slice(0, values.length - (values.length % 9)));
}

/** OBJ: Ecken (`v`) und Flächen (`f`, auch Vielecke als Fächer; negative Indizes relativ). */
export function parseObj(text: string): Float32Array {
  const vertices: number[][] = [];
  const out: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('v ')) {
      const [, x, y, z] = line.split(/\s+/);
      vertices.push([Number(x), Number(y), Number(z)]);
    } else if (line.startsWith('f ')) {
      const idx = line
        .split(/\s+/)
        .slice(1)
        .map((part) => {
          const n = Number.parseInt(part.split('/')[0] ?? '', 10);
          return n < 0 ? vertices.length + n : n - 1;
        });
      for (let i = 1; i + 1 < idx.length; i++) {
        for (const k of [idx[0]!, idx[i]!, idx[i + 1]!]) {
          const v = vertices[k];
          if (!v) continue;
          out.push(v[0]!, v[1]!, v[2]!);
        }
      }
    }
  }
  return new Float32Array(out.slice(0, out.length - (out.length % 9)));
}

/** Volumen und Maße eines STL/OBJ-Modells; `null`, wenn das Format hier nicht auswertbar ist (3MF, STEP). */
export function analyzeSimpleModel(name: string, buffer: ArrayBuffer): MeshStats | null {
  const ext = previewExtension(name);
  if (ext === 'stl') return statsFromTriangles(parseStl(buffer));
  if (ext === 'obj') return statsFromTriangles(parseObj(new TextDecoder().decode(buffer)));
  return null;
}

const formats = new Map<string, Intl.NumberFormat>();
function decimals(lang: Language, digits: number): Intl.NumberFormat {
  const key = `${lang}:${digits}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(LOCALES[lang], { maximumFractionDigits: digits });
    formats.set(key, format);
  }
  return format;
}

/** [42, 18, 12.5] → "42 × 18 × 12,5 mm" (de) bzw. "42 × 18 × 12.5 mm" (en). */
export function formatSize(size: readonly [number, number, number], lang: Language): string {
  return `${size.map((v) => decimals(lang, 1).format(v)).join(' × ')} mm`;
}

/** 6 → "6 cm³", 12.34 → "12,3 cm³", 0.034 → "0,03 cm³" (de). */
export function formatVolume(volumeCm3: number, lang: Language): string {
  return `${decimals(lang, volumeCm3 < 1 ? 2 : 1).format(volumeCm3)} cm³`;
}
