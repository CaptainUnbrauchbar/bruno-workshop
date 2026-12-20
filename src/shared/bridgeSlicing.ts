// What the app uses of the bridge's slicing on the server (AP-60, `bruno-bridge` src/shared/slicing.ts, tag
// "Slicing" of its OpenAPI document): the app's own copy, kept in step by hand, like ./bridge.ts for the rest of the
// bridge. The client imports the types only and checks the answers with small guards (client/lib/blp.ts for the
// preview); the tests check those guards against these schemas.

import { z } from 'zod';
import { BLP_FORMAT, BLP_MAJOR } from './slicing';

/**
 * The JSON header of a preview file (BLP v1, `GET /api/slicings/{id}/preview`). A newer minor version may add keys:
 * they pass and are ignored.
 */
export const SlicingPreviewHeaderSchema = z.object({
  format: z.literal(BLP_FORMAT),
  version: z.literal(BLP_MAJOR),
  /** What wrote the G-code, e.g. `OrcaSlicer 2.5.4`. */
  source: z.string(),
  /** The colours of the filaments by their index, `#RRGGBB`. */
  filaments: z.array(z.string()),
  /** One step of x and y, in mm (0.02). */
  xy_quantum_mm: z.number().positive(),
  /** One step of `layers.z` and `layers.h`, in mm (0.01). */
  z_quantum_mm: z.number().positive(),
  /** The names of the features by their id. */
  features: z.array(z.string()),
  /** `[xmin, ymin, zmin, xmax, ymax, zmax]` in mm, in the coordinates of the bed; all 0 without a path. */
  bbox_mm: z.array(z.number()).length(6),
  layer_count: z.number().int().min(0),
  path_count: z.number().int().min(0),
  /** All points; the segments to draw are `point_count - path_count`. */
  point_count: z.number().int().min(0),
  /** Present when the print had more segments than the bridge's budget: simplified further, infill thinned. */
  reduced: z.literal(true).optional(),
  /** Parallel lists, one entry per layer. */
  layers: z.object({
    /** The top of each layer, in steps of `z_quantum_mm`. */
    z: z.array(z.number().int()),
    /** The thickness of each layer, in the same steps. */
    h: z.array(z.number().int()),
    /** The length of each layer's block in bytes. */
    bytes: z.array(z.number().int().min(0)),
    paths: z.array(z.number().int().min(0)),
    points: z.array(z.number().int().min(0)),
  }),
});
export type SlicingPreviewHeader = z.infer<typeof SlicingPreviewHeaderSchema>;
