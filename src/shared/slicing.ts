// The fixed values of the bridge's slicing on the server (AP-60, `bruno-bridge` src/shared/slicing.ts), without zod:
// the client imports them at run time (the decoder of the layer preview, the guards of the slicing calls); the zod
// schemas in ./bridgeSlicing.ts build on them. Kept in step with the bridge by hand.

// --- The layer preview: BLP v1 ("bruno layer preview") ---------------------------------------------------------
//
// `GET /api/slicings/{id}/preview` answers a file in this format: the paths the sliced G-code prints, per layer and by
// feature, quantised and packed.
//
//   bytes 0–3    the magic `BLPV`
//   byte  4      major version, 1 – a reader refuses another major
//   byte  5      minor version – a minor only adds keys to the header or feature ids at the end
//   bytes 6–7    reserved
//   bytes 8–11   H, the length of the header (uint32, little endian)
//   then         H bytes of UTF-8 JSON: the header (`SlicingPreviewHeader` in ./bridgeSlicing.ts)
//   then         one block per layer, in layer order; block i has `layers.bytes[i]` bytes
//
// A layer's block is its paths until the block ends. A path: `kind` (uvarint: the feature id plus 32 times the
// filament index), the line width in steps of 0.01 mm (uvarint), the number of points n ≥ 2 (uvarint), then n times
// `dx`, `dy` (svarint each) in steps of `xy_quantum_mm`: the first point of a path relative to the last point of the
// path before it in the same layer, the first path of a layer relative to (0, 0). Varints are LEB128, signed ones
// zigzag.

export const BLP_MAGIC = 'BLPV';
export const BLP_MAJOR = 1;
export const BLP_FORMAT = 'bruno-layer-preview';
/** The bytes before the header: magic, versions, reserved, the header's length. */
export const BLP_PREAMBLE_BYTES = 12;
/** `kind` = feature id + this × filament index. */
export const BLP_KIND_FILAMENT = 32;

/**
 * The features by their id, the index in this list. Append only on the bridge: an id never changes its meaning, and
 * a reader draws an id it does not know as `other`.
 */
export const BLP_FEATURES = [
  'other',
  'outer_wall',
  'inner_wall',
  'overhang_wall',
  'sparse_infill',
  'solid_infill',
  'top_surface',
  'bottom_surface',
  'bridge',
  'gap_fill',
  'skirt',
  'brim',
  'support',
  'support_interface',
  'support_transition',
  'prime_tower',
  'ironing',
] as const;
export type BlpFeature = (typeof BLP_FEATURES)[number];
