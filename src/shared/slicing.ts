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

// --- What can be sliced --------------------------------------------------------------------------------------------

/** What a bridge slices when it does not say so: one from before the 3MF projects (docs/SLICING_3MF.md, umbrella). */
export const SLICING_OLD_BRIDGE = {
  model_formats: ['stl'],
  max_filaments: 1,
  max_copies: 1,
  max_models: 1,
} as const;
/** The highest number of a colour (a project's filament) and of a plate a start can name. */
export const SLICING_MAX_COLOUR = 64;
export const SLICING_MAX_PLATE = 1000;
/** How many copies of a model a start can ask for; what the bridge takes is its `max_copies`. */
export const SLICING_MAX_COPIES = 100;
/** How many different STLs of a request a start can put on one plate; what the bridge takes is its `max_models`. */
export const SLICING_MAX_MODELS = 16;

/** Another STL of the same request on the same plate, and how often. */
export type SlicingOther = { file_id: number; copies: number };
/** Everything on the plate: the model and the others. */
export const piecesOf = (copies: number, others: readonly SlicingOther[]): number =>
  others.reduce((all, other) => all + other.copies, copies);
/** Whether every model is named once, the start's own included. */
export const othersOnce = (start: {
  file_id: number;
  others?: readonly SlicingOther[] | undefined;
}): boolean =>
  new Set([start.file_id, ...(start.others ?? []).map((other) => other.file_id)]).size ===
  (start.others ?? []).length + 1;

/** A file that is sliced already: made for one printer, it belongs in the queue's upload. */
export const isSlicedFile = (filename: string): boolean => /\.gcode(\.3mf)?$/i.test(filename);

/** The format of a model file as the bridge names it (`model_formats`), by its ending; `null` for anything else. */
export function sliceableFormat(filename: string): 'stl' | '3mf' | null {
  if (/\.stl$/i.test(filename)) return 'stl';
  return /\.3mf$/i.test(filename) && !isSlicedFile(filename) ? '3mf' : null;
}

// --- Slicings ------------------------------------------------------------------------------------------------------

/** Where a process profile comes from: the server's own presets, or the owner's mirrored from the desktop. */
export const SLICING_PROFILE_SOURCES = ['server', 'desktop'] as const;
export type SlicingProfileSource = (typeof SLICING_PROFILE_SOURCES)[number];

/** The speed a profile prints at, as OrcaSlicer's presets for the P2S name their two lines. */
export const SLICING_PROFILE_SPEEDS = ['standard', 'high_quality'] as const;
export type SlicingProfileSpeed = (typeof SLICING_PROFILE_SPEEDS)[number];

/**
 * The variant of OrcaSlicer's P2S presets beside the layer height (`0.20mm High Quality @BBL P2S`,
 * `0.12mm Balanced Quality @BBL P2S`), in the order the profile sheet offers them; the bridge may add others.
 */
export const SLICING_PROFILE_VARIANTS = ['high_quality', 'balanced_quality', 'standard'] as const;
export type SlicingProfileVariant = (typeof SLICING_PROFILE_VARIANTS)[number];

/** The kind of the printer's nozzle: a standard or a high-flow one. */
export const NOZZLE_FLOWS = ['standard', 'high_flow'] as const;
export type NozzleFlow = (typeof NOZZLE_FLOWS)[number];

/** The word OrcaSlicer's presets give a layer height (`0.16mm Fine`, `0.24mm Draft`). */
export const SLICING_PROFILE_QUALITIES = [
  'extra_fine',
  'fine',
  'optimal',
  'standard',
  'draft',
  'extra_draft',
] as const;
export type SlicingProfileQuality = (typeof SLICING_PROFILE_QUALITIES)[number];

/** `fetching` → `slicing` → `importing` → `done`; from the first two also `cancelled`; from any of the three `failed`. */
export const SLICING_STATUSES = ['fetching', 'slicing', 'importing', 'done', 'failed', 'cancelled'] as const;
export type SlicingStatus = (typeof SLICING_STATUSES)[number];
export const ACTIVE_SLICING_STATUSES: readonly SlicingStatus[] = ['fetching', 'slicing', 'importing'];

/** Why a slicing failed; the bridge may add codes (its `message` says it in the reader's language). */
export const SLICING_ERROR_CODES = [
  'app_unreachable',
  'model_not_found',
  'model_not_stl',
  'model_too_large',
  'model_invalid',
  'profile_missing',
  'job_refused',
  'preset_invalid',
  'settings_refused',
  'filament_plate_mismatch',
  'does_not_fit',
  'copies_do_not_fit',
  'too_complex',
  'timeout',
  'slicer_busy',
  'slicer_unavailable',
  'slicing_failed',
  'result_invalid',
  'interrupted',
  'internal',
  // Refusals of a slicing through the app, before it began.
  'already_released',
  'spool_unknown',
  'profile_unknown',
  'profile_wrong_nozzle',
  'nozzle_unknown',
  'no_machine_preset',
  'plate_unknown',
  'queue_full',
  // A 3MF project (docs/SLICING_3MF.md in the umbrella repo).
  'project_invalid',
  'project_unsupported',
  'project_sliced',
  'project_too_large',
  'plate_missing',
  'plate_unknown_in_project',
  'colours_missing',
  'materials_mixed',
  'too_many_filaments',
  'colours_lost',
] as const;
export type SlicingErrorCode = (typeof SLICING_ERROR_CODES)[number];

/** How many copies would have fitted, from an error `copies_do_not_fit` ("16 of 40"); `null` when not known. */
export function copiesThatFit(
  error: { code: string; detail: string | null } | null | undefined,
): number | null {
  const fit =
    error?.code === 'copies_do_not_fit' ? /^(\d+) of \d+$/.exec(error.detail ?? '')?.[1] : undefined;
  return Number(fit) || null;
}

/** What a finished slicing has to say without having failed; the bridge may add codes. */
export const SLICING_WARNING_CODES = [
  'filament_preset_fallback',
  'filament_preset_unverified',
  'slicer_warning',
  'no_preview',
  'replaced_job_kept',
  // A 3MF project: an object was set onto the bed, the author's arrangement was given up.
  'objects_set_down',
  'objects_arranged',
] as const;
export type SlicingWarningCode = (typeof SLICING_WARNING_CODES)[number];

/** The print lies differently than its project shows it: said wherever the way to the release is. */
export const SLICING_LAYOUT_WARNINGS: readonly string[] = [
  'objects_set_down',
  'objects_arranged',
] satisfies SlicingWarningCode[];

/** Why the job a slicing was to replace stays: the `detail` of the warning `replaced_job_kept`. */
export const SLICING_REPLACED_KEPT_REASONS = ['released', 'started', 'ended', 'other_request'] as const;
export type SlicingReplacedKeptReason = (typeof SLICING_REPLACED_KEPT_REASONS)[number];
