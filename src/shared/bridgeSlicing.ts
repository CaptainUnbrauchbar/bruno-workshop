// What the app uses of the bridge's slicing on the server (AP-60, `bruno-bridge` src/shared/slicing.ts, tag
// "Slicing" of its OpenAPI document): the app's own copy, kept in step by hand, like ./bridge.ts for the rest of the
// bridge. The client imports the types only and checks the answers with small guards (client/lib/blp.ts for the
// preview); the tests check those guards against these schemas.

import { z } from 'zod';
import { BridgeFilamentTargetSchema } from './bridge';
import {
  BLP_FORMAT,
  BLP_MAJOR,
  SLICING_MAX_COLOUR,
  SLICING_MAX_COPIES,
  SLICING_MAX_MODELS,
  SLICING_MAX_PLATE,
  type SlicingErrorCode,
  type SlicingProfileQuality,
  type SlicingProfileSource,
  type SlicingProfileSpeed,
  type SlicingProfileVariant,
  type NozzleFlow,
  type SlicingStatus,
  type SlicingWarningCode,
} from './slicing';

const isoTime = z.string();
/** A value of a known list, or another string from a newer bridge (the client shows a fallback). */
const openEnum = <T extends string>() => z.string() as unknown as z.ZodType<T | (string & {})>;

// --- Profiles (`GET /api/slicing/profiles`) ------------------------------------------------------------------------

export const SlicingProfileSchema = z.object({
  /** Names the profile in `POST /api/slicings`: its source and its preset name. */
  id: z.string(),
  /** The preset's name as OrcaSlicer shows it. */
  name: z.string(),
  /** `server` or `desktop` (the owner's own); the bridge may add sources. */
  source: openEnum<SlicingProfileSource>(),
  /** The layer height, from the preset or the name of the system preset it inherits; `null` when neither says. */
  layer_height_mm: z.number().positive().nullable(),
  /** Whether the profile generates supports. */
  supports: z.boolean(),
  /** OrcaSlicer's `support_type` when the preset sets it, e.g. `tree(auto)`. */
  support_type: z.string().nullable(),
  /** The system preset it builds on, e.g. `0.20mm High Quality @BBL P2S`. */
  inherits: z.string().nullable(),
  /**
   * The facets the bridge reads from the preset (since bridge PR 173): the speed, the word of the layer height, and
   * whether the supports are tree supports; `null` when the files do not say. Missing from an older bridge: the app
   * then reads the name itself (client/lib/slicing.ts).
   */
  speed: openEnum<SlicingProfileSpeed>().nullable().optional(),
  quality: openEnum<SlicingProfileQuality>().nullable().optional(),
  tree_supports: z.boolean().nullable().optional(),
  /**
   * The variant beside the layer height, as OrcaSlicer names its presets (`high_quality`, `standard`,
   * `balanced_quality`, or another from a newer bridge); `null` when the files do not say. Missing from a bridge
   * before the nozzle's profiles: the app then takes `speed`.
   */
  variant: openEnum<SlicingProfileVariant>().nullable().optional(),
});

/** The nozzle a slicing is for: its diameter and whether it is a high-flow one; `null` when unknown. */
export const SlicingNozzleSchema = z.object({
  diameter_mm: z.number().positive().nullable(),
  flow: openEnum<NozzleFlow>().nullable(),
});
export type SlicingNozzle = z.infer<typeof SlicingNozzleSchema>;
export type SlicingProfile = z.infer<typeof SlicingProfileSchema>;

export const SlicingProfileListSchema = z.object({
  /** The server's first, each group by layer height and name. */
  profiles: z.array(SlicingProfileSchema),
  /** The printer preset every slicing uses; `null`: the server has none, nothing can be sliced. */
  machine: z.string().nullable(),
  max_model_bytes: z.number().int(),
  /** `["stl"]`, for apps from before the 3MF projects. */
  formats: z.array(z.string()),
  /** The model files a slicing takes, by their ending; missing from an older bridge: `["stl"]`. */
  model_formats: z.array(z.string()).optional(),
  /** How many different filaments one print may have; missing from an older bridge: 1. */
  max_filaments: z.number().int().min(1).optional(),
  /** How many copies of a model one slicing takes; missing from an older bridge, which ignores `copies`: 1. */
  max_copies: z.number().int().min(1).optional(),
  /** How many different STLs one slicing takes; missing from an older bridge, which ignores `others`: 1. */
  max_models: z.number().int().min(1).optional(),
  /** A stand-in slices (a bridge with mock hardware): the results are made up. */
  mock: z.boolean(),
  /**
   * The printer's nozzle, for which the profiles are listed. `known` only with both the diameter and the flow type;
   * otherwise the list is empty and a start is refused (409, `slicing.nozzle_unknown` in `error.details[0].path`;
   * a profile of another nozzle: `slicing.profile_wrong_nozzle`). Missing from an older bridge: no nozzle row.
   */
  nozzle: SlicingNozzleSchema.extend({ known: z.boolean() }).optional(),
});
export type SlicingProfileList = z.infer<typeof SlicingProfileListSchema>;

// --- A slicing -------------------------------------------------------------------------------------------------------

/** Degrees about the bed's axes, applied about X, then Y, then Z; then the model is set down and centred. */
export const SlicingRotationSchema = z.object({ x: z.number(), y: z.number(), z: z.number() });
export type SlicingRotation = z.infer<typeof SlicingRotationSchema>;

/** What a colour is printed with: what is in a slot, a spool of the inventory, or a material with a colour. */
export const BridgeFilamentChoiceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('slot'), target: BridgeFilamentTargetSchema }),
  z.object({ kind: z.literal('spool'), spool_id: z.number().int().positive() }),
  z.object({
    kind: z.literal('material'),
    material: z.string().min(1).max(50),
    color_hex: z
      .string()
      .regex(/^#[0-9A-Fa-f]{6}$/)
      .nullable(),
  }),
]);
export type BridgeFilamentChoice = z.infer<typeof BridgeFilamentChoiceSchema>;

/**
 * `POST /api/slicings` (202 with the slicing). Exactly one of `target` and `filaments`. A refused choice of filaments
 * is a 409 with `slicing.materials_mixed`, `slicing.too_many_filaments` or `slicing.external_one_colour` in
 * `error.details[0].path`.
 */
export const StartSlicingBodySchema = z.object({
  request_id: z.number().int().positive(),
  file_id: z.number().int().positive(),
  /** The plate of a 3MF project; `null` or missing: an STL, or the only one. */
  plate: z.number().int().min(1).max(SLICING_MAX_PLATE).nullable().optional(),
  profile_id: z.string().min(1).max(300),
  /** Everything in what is in this slot. */
  target: BridgeFilamentTargetSchema.optional(),
  /** A filament for every colour the plate uses, by the project's filament number, each colour once. */
  filaments: z
    .array(
      z.object({
        colour: z.number().int().min(1).max(SLICING_MAX_COLOUR),
        filament: BridgeFilamentChoiceSchema,
      }),
    )
    .min(1)
    .max(SLICING_MAX_COLOUR)
    .optional(),
  rotate: SlicingRotationSchema.optional(),
  /** OrcaSlicer lays the model down itself; `rotate` is then ignored. */
  orient: z.boolean().optional(),
  /**
   * How often the model, or the whole plate, lies on the bed, arranged by OrcaSlicer; missing: once. When not all fit
   * the slicing fails with `copies_do_not_fit`.
   */
  copies: z.number().int().min(1).max(SLICING_MAX_COPIES).optional(),
  /**
   * Further STLs of the request on the same plate, each file once, in the same filament and profile; only beside an
   * STL. `rotate` turns the model of `file_id` alone.
   */
  others: z
    .array(
      z.object({
        file_id: z.number().int().positive(),
        copies: z.number().int().min(1).max(SLICING_MAX_COPIES),
      }),
    )
    .max(SLICING_MAX_MODELS - 1)
    .optional(),
  /**
   * The job of an earlier result of this model to replace: the bridge deletes it inside the queue's transaction when
   * the new result is imported, only while it still waits on hold; otherwise it stays and the slicing carries the
   * warning `replaced_job_kept`. Any other id is ignored.
   */
  replaces_job_id: z.number().int().positive().nullable().optional(),
});
export type StartSlicingBody = z.infer<typeof StartSlicingBodySchema>;

export const SlicingErrorSchema = z.object({
  code: openEnum<SlicingErrorCode>(),
  /** In the language of the request (or of the live connection). */
  message: z.string(),
  /** OrcaSlicer's own error text, or the server's reason for a refusal, in English. */
  detail: z.string().nullable(),
  exit_code: z.number().int().nullable(),
});
export type SlicingError = z.infer<typeof SlicingErrorSchema>;

export const SlicingWarningSchema = z.object({
  code: openEnum<SlicingWarningCode>(),
  message: z.string(),
  detail: z.string().nullable(),
});
export type SlicingWarning = z.infer<typeof SlicingWarningSchema>;

export const SlicingResultSchema = z.object({
  print_time_seconds: z.number().int().min(0).nullable(),
  /** Model and supports. */
  filament_grams: z.number().min(0).nullable(),
  support_grams: z.number().min(0).nullable(),
  filament_meters: z.number().min(0).nullable(),
  layer_count: z.number().int().min(0).nullable(),
  /** Whether `GET /api/slicings/{id}/preview` has the layers (BLP v1). */
  preview: z.boolean(),
});
export type SlicingResult = z.infer<typeof SlicingResultSchema>;

export const SlicingFilamentSchema = z.object({
  preset: z.string(),
  preset_source: z.string(),
  filament_id: z.string().nullable(),
  material: z.string().nullable(),
  color_hex: z.string().nullable(),
});
export type SlicingFilament = z.infer<typeof SlicingFilamentSchema>;

/** One filament of a slicing, with the colours of the project printed in it. */
export const SlicingUsedFilamentSchema = SlicingFilamentSchema.extend({
  /** By their filament numbers in the project; none for an STL. */
  colours: z.array(z.number().int().min(1)),
  spool_id: z.number().int().positive().nullable(),
  /** The slot the job's filament was given; `null`: the pre-flight finds one. */
  target: BridgeFilamentTargetSchema.nullable(),
  /** All of it the print takes, `purged_grams` (purged at changes, and the prime tower) included. */
  grams: z.number().min(0).nullable(),
  purged_grams: z.number().min(0).nullable(),
});
export type SlicingUsedFilament = z.infer<typeof SlicingUsedFilamentSchema>;

export const SlicingSchema = z.object({
  id: z.string().min(1),
  request_id: z.number().int().positive(),
  file_id: z.number().int().positive(),
  filename: z.string().nullable(),
  /** The plate of a 3MF project; `null` for an STL, missing from an older bridge. */
  plate: z.number().int().min(1).nullable().optional(),
  status: openEnum<SlicingStatus>(),
  /** When `status` was reached: count the seconds from it. */
  status_since: isoTime,
  created_at: isoTime,
  ended_at: isoTime.nullable(),
  profile: z.object({ id: z.string(), name: z.string() }),
  /** `null` for a slicing through the app (slicing for users): a spool or material, no slot; see `filament`. */
  target: BridgeFilamentTargetSchema.nullable(),
  /** `app`: a person sliced their own request through the app; absent on an older bridge (then `admin`). */
  origin: z.enum(['admin', 'app']).optional(),
  spool_id: z.number().int().positive().nullable(),
  filament: SlicingFilamentSchema.nullable(),
  /** Every filament of the print, each once; `filament` is the first. Missing from an older bridge. */
  filaments: z.array(SlicingUsedFilamentSchema).optional(),
  /** How often the print changes the filament; `null` until `done`, missing from an older bridge. */
  filament_changes: z.number().int().min(0).nullable().optional(),
  rotate: SlicingRotationSchema,
  orient: z.boolean(),
  /** How often it lies on the bed; the figures are those of all. Missing from an older bridge: 1. */
  copies: z.number().int().min(1).optional(),
  /** The further STLs on the same plate; missing from an older bridge: none. */
  others: z
    .array(
      z.object({
        file_id: z.number().int().positive(),
        filename: z.string().nullable(),
        copies: z.number().int().min(1),
      }),
    )
    .optional(),
  /** The nozzle it is sliced for; missing from an older bridge. */
  nozzle: SlicingNozzleSchema.optional(),
  /** The job this slicing replaces once its result is imported; `null` for none or an id that was ignored. */
  replaces_job_id: z.number().int().positive().nullable().optional(),
  plate_type: z.string().nullable(),
  /** While `fetching`: how much of the model has arrived. */
  fetched_bytes: z.number().int().min(0).nullable(),
  total_bytes: z.number().int().min(0).nullable(),
  error: SlicingErrorSchema.nullable(),
  warnings: z.array(SlicingWarningSchema),
  /** The job the result became (on hold); `null` until `done`, and again once that job was deleted. */
  job_id: z.number().int().positive().nullable(),
  result: SlicingResultSchema.nullable(),
});
export type Slicing = z.infer<typeof SlicingSchema>;

export const SlicingListSchema = z.object({
  /** The newest first. */
  slicings: z.array(SlicingSchema),
  /** The slicing under way, whatever the list was narrowed to: only one runs at a time. */
  active_id: z.string().nullable(),
});
export type SlicingList = z.infer<typeof SlicingListSchema>;

// --- The preview -----------------------------------------------------------------------------------------------------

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
