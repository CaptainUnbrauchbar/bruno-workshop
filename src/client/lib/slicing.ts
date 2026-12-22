// The logic of the slicing view (AP-61), DOM-free: the profiles by their facets (layer height × variant × tree
// supports) and the owner's own ones, the spools to slice for, the turn of the model as the bridge takes it, and the
// state of a slicing. The view is pages/SlicingPage.tsx.

import type { BridgeFilamentTarget, BridgeSlot } from '../../shared/bridge';
import type { Slicing, SlicingProfile, SlicingRotation } from '../../shared/bridgeSlicing';
import {
  ACTIVE_SLICING_STATUSES,
  SLICING_PROFILE_VARIANTS,
  type SlicingProfileVariant,
  type SlicingStatus,
} from '../../shared/slicing';
import { isExternalSlot, swatchColor } from './slots';

// --- Profiles ---------------------------------------------------------------------------------------------------
//
// The server mirrors OrcaSlicer's presets for the P2S and the printer's nozzle (`0.20mm High Quality @BBL P2S`,
// `0.12mm Balanced Quality @BBL P2S`), each with and without tree supports. The sheet offers them by three facets:
// the layer height, the variant beside it and tree supports; combinations OrcaSlicer does not have are disabled.

/** A variant: `high_quality`, `balanced_quality`, `standard`, or another a newer bridge names. */
export type Variant = string;

export interface ProfileFacets {
  layerMm: number | null;
  variant: Variant | null;
  supports: boolean;
}

const VARIANT_WORDS: Record<string, SlicingProfileVariant> = {
  'high quality': 'high_quality',
  'balanced quality': 'balanced_quality',
  standard: 'standard',
};
const variantOfWords = (words: string | undefined) =>
  words ? (VARIANT_WORDS[words.trim().toLowerCase()] ?? null) : null;

/**
 * The variant of a profile: the bridge's `variant`; else (a bridge before the nozzle's profiles) its `speed`, then
 * the name (`… - High Quality speed`, `0.12mm Balanced Quality @BBL P2S`), then the system preset it inherits;
 * `null` when none says.
 */
export function variantOf(profile: SlicingProfile): Variant | null {
  if (typeof profile.variant === 'string' && profile.variant !== '') return profile.variant;
  if (profile.speed === 'high_quality' || profile.speed === 'standard') return profile.speed;
  return variantOfName(profile.name) ?? variantOfWords(PRESET_VARIANT.exec(profile.inherits ?? '')?.[1]);
}

const PRESET_VARIANT = /\d\s*mm\s+(high quality|balanced quality|standard)\s*@/i;

/** The variant a profile's name says (`… - High Quality speed`, `0.12mm Balanced Quality @BBL P2S …`), else `null`. */
export function variantOfName(name: string): SlicingProfileVariant | null {
  const named = /-\s*(high quality|standard|balanced quality)\s+speed/i.exec(name)?.[1];
  return variantOfWords(named) ?? variantOfWords(PRESET_VARIANT.exec(name)?.[1]);
}

/** Whether a profile makes tree supports, the third facet: the bridge's `tree_supports`, else `supports`. */
export const treeSupportsOf = (profile: SlicingProfile): boolean => profile.tree_supports ?? profile.supports;

export function facetsOf(profile: SlicingProfile): ProfileFacets {
  return { layerMm: profile.layer_height_mm, variant: variantOf(profile), supports: treeSupportsOf(profile) };
}

const sameMm = (a: number | null, b: number | null) => a !== null && b !== null && Math.abs(a - b) < 0.001;
const isServer = (profile: SlicingProfile) => profile.source === 'server';

/** The variants in the sheet's order: OrcaSlicer's three first, then any other a newer bridge names. */
function byVariantOrder(a: Variant, b: Variant): number {
  const order = (v: Variant) => {
    const index = (SLICING_PROFILE_VARIANTS as readonly string[]).indexOf(v);
    return index < 0 ? SLICING_PROFILE_VARIANTS.length : index;
  };
  return order(a) - order(b) || a.localeCompare(b);
}

/** The server's presets with all three facets: the ones the sheet offers. */
function facetted(profiles: readonly SlicingProfile[]): { profile: SlicingProfile; facets: ProfileFacets }[] {
  return profiles
    .filter(isServer)
    .map((profile) => ({ profile, facets: facetsOf(profile) }))
    .filter(({ facets }) => facets.layerMm !== null && facets.variant !== null);
}

export interface FacetGrid {
  /** The layer heights the server's presets offer, finest first. */
  layers: number[];
  /** Every variant of any layer height, in the sheet's order. */
  variants: Variant[];
  /** Some preset of the server makes tree supports and some does not: the switch is offered. */
  supportsToggle: boolean;
}

/** The facets of the server's presets (for the printer's nozzle): the three rows of the profile sheet. */
export function facetGrid(profiles: readonly SlicingProfile[]): FacetGrid {
  const layers: number[] = [];
  const variants = new Set<Variant>();
  const supports = new Set<boolean>();
  for (const { facets } of facetted(profiles)) {
    if (!layers.some((mm) => sameMm(mm, facets.layerMm))) layers.push(facets.layerMm!);
    variants.add(facets.variant!);
    supports.add(facets.supports);
  }
  layers.sort((a, b) => a - b);
  return { layers, variants: [...variants].sort(byVariantOrder), supportsToggle: supports.size > 1 };
}

/** The variants the server has at a layer height, in the sheet's order: the others are disabled. */
export function variantsAt(profiles: readonly SlicingProfile[], layerMm: number | null): Variant[] {
  const found = new Set<Variant>();
  for (const { facets } of facetted(profiles))
    if (sameMm(facets.layerMm, layerMm)) found.add(facets.variant!);
  return [...found].sort(byVariantOrder);
}

/** Whether the server has a preset with and one without tree supports at this layer height and variant. */
export function supportsChoiceAt(
  profiles: readonly SlicingProfile[],
  layerMm: number | null,
  variant: Variant | null,
) {
  const found = new Set<boolean>();
  for (const { facets } of facetted(profiles)) {
    if (sameMm(facets.layerMm, layerMm) && facets.variant === variant) found.add(facets.supports);
  }
  return found.size > 1;
}

/** The server's preset of these facets; `null` when it has none. */
export function facetProfile(
  profiles: readonly SlicingProfile[],
  facets: ProfileFacets,
): SlicingProfile | null {
  return (
    facetted(profiles).find(
      ({ facets: own }) =>
        sameMm(own.layerMm, facets.layerMm) &&
        own.variant === facets.variant &&
        own.supports === facets.supports,
    )?.profile ?? null
  );
}

/**
 * The nearest facets the server has: the layer height as wished (else the nearest), the variant as wished when that
 * layer height has it – else its only one, or the first in the sheet's order –, and tree supports as wished when that
 * preset exists either way. A tap on a layer height picks its variant by this.
 */
export function settleFacets(profiles: readonly SlicingProfile[], wished: ProfileFacets): ProfileFacets {
  const { layers } = facetGrid(profiles);
  if (layers.length === 0) return wished;
  const target = wished.layerMm ?? layers[Math.floor((layers.length - 1) / 2)]!;
  const layerMm = layers.reduce((best, mm) => (Math.abs(mm - target) < Math.abs(best - target) ? mm : best));
  const variants = variantsAt(profiles, layerMm);
  const variant =
    wished.variant !== null && variants.includes(wished.variant) ? wished.variant : variants[0]!;
  const supports = facetProfile(profiles, { layerMm, variant, supports: wished.supports })
    ? wished.supports
    : !wished.supports;
  return { layerMm, variant, supports };
}

/**
 * The facets to show for a server preset; for any other the starting point of the sheet: 0.20 mm where the nozzle has
 * it (else its middle layer height), High Quality where that has it, tree supports.
 */
export function facetsFor(
  profiles: readonly SlicingProfile[],
  profile: SlicingProfile | null,
): ProfileFacets {
  if (profile && isServer(profile)) {
    const own = facetsOf(profile);
    if (facetProfile(profiles, own)) return own;
  }
  const { layers } = facetGrid(profiles);
  const layerMm = layers.find((mm) => sameMm(mm, 0.2)) ?? layers[Math.floor((layers.length - 1) / 2)] ?? null;
  return settleFacets(profiles, { layerMm, variant: 'high_quality', supports: true });
}

/** The owner's own profiles (mirrored from the desktop), in the bridge's order. */
export function ownProfiles(profiles: readonly SlicingProfile[]): SlicingProfile[] {
  return profiles.filter((profile) => !isServer(profile));
}

/** How many own profiles the sheet lists before it offers the search over all of them. */
export const OWN_PROFILES_SHOWN = 8;

/** The profiles whose name holds every word of `query`, any case. */
export function searchProfiles(profiles: readonly SlicingProfile[], query: string): SlicingProfile[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...profiles];
  return profiles.filter((profile) => {
    const name = profile.name.toLowerCase();
    return words.every((word) => name.includes(word));
  });
}

/** The profile to start with: the one used last on this device if it still exists, else 0.20 mm, High Quality, tree
 * supports, else the first. */
export function defaultProfile(
  profiles: readonly SlicingProfile[],
  rememberedId: string | null,
): SlicingProfile | null {
  const remembered = rememberedId ? profiles.find((p) => p.id === rememberedId) : undefined;
  if (remembered) return remembered;
  return facetProfile(profiles, facetsFor(profiles, null)) ?? profiles[0] ?? null;
}

// --- What this device remembers -----------------------------------------------------------------------------------

export interface ChoiceStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStore(): ChoiceStore | null {
  try {
    return (globalThis as { localStorage?: ChoiceStore }).localStorage ?? null;
  } catch {
    return null;
  }
}

const PROFILE_KEY = 'slicing-profile';

/** The profile chosen last on this device (a hint for the next slicing, nothing more). */
export function rememberedProfileId(store: ChoiceStore | null = browserStore()): string | null {
  try {
    return store?.getItem(PROFILE_KEY) ?? null;
  } catch {
    return null;
  }
}

export function rememberProfile(id: string, store: ChoiceStore | null = browserStore()): void {
  try {
    store?.setItem(PROFILE_KEY, id);
  } catch {
    // Private mode or a full store: the next slicing starts from the default.
  }
}

// --- Spools -----------------------------------------------------------------------------------------------------

export interface SpoolOption {
  key: string;
  target: BridgeFilamentTarget;
  slot: BridgeSlot;
  external: boolean;
  /** The app's spool in the slot: its name, else what the printer reports (material). */
  name: string | null;
  material: string | null;
  colorHex: string | null;
  /** Grams left on the app's spool; `null` without one. */
  grams: number | null;
  /** An AMS slot the printer reports empty. */
  empty: boolean;
}

export const targetKey = (target: BridgeFilamentTarget): string =>
  target.kind === 'external' ? 'external' : `${target.unit}/${target.slot}`;

/** The positions to slice for: every AMS slot and the external holder, as the bridge lists them. */
export function spoolOptions(slots: readonly BridgeSlot[] | undefined): SpoolOption[] {
  return (slots ?? []).map((slot) => {
    const external = slot.external || isExternalSlot(slot);
    const target: BridgeFilamentTarget = external
      ? { kind: 'external' }
      : { kind: 'ams', unit: slot.ams_id, slot: slot.tray_id };
    const material = slot.spool?.material ?? slot.reported?.tray_type ?? null;
    const empty = !external && slot.present === false;
    return {
      key: targetKey(target),
      target,
      slot,
      external,
      name: empty ? null : (slot.spool?.name ?? (material || null)),
      material: material || null,
      colorHex: empty ? null : swatchColor(slot.spool?.color_hex ?? slot.reported?.color_hex),
      grams: slot.spool ? Math.max(0, slot.spool.quantity_g) : null,
      empty,
    };
  });
}

/** Whether the bridge can slice for it: a filled slot with a known material (an empty or unknown one is a 409). */
export const isSliceable = (option: SpoolOption): boolean => !option.empty && option.material !== null;

/** The spool to start with: the one of the last slicing, else one in the request's colour, else the one feeding, else
 * the first that can be sliced for. */
export function defaultSpool(
  options: readonly SpoolOption[],
  preferredKey: string | null,
  requestColorHex: string | null | undefined,
): SpoolOption | null {
  const usable = options.filter(isSliceable);
  const preferred = preferredKey ? usable.find((o) => o.key === preferredKey) : undefined;
  if (preferred) return preferred;
  const color = requestColorHex?.toUpperCase();
  const byColor = color ? usable.find((o) => o.colorHex?.slice(0, 7) === color) : undefined;
  return byColor ?? usable.find((o) => o.slot.in_use) ?? usable[0] ?? null;
}

/** The spool does not hold what the print takes: only a warning, the print may still be released. */
export function spoolRunsShort(
  neededGrams: number | null | undefined,
  option: { grams: number | null } | null | undefined,
): { left: number; needed: number } | null {
  if (neededGrams === null || neededGrams === undefined || !option || option.grams === null) return null;
  return neededGrams > option.grams ? { left: option.grams, needed: neededGrams } : null;
}

// --- The turn of the model ------------------------------------------------------------------------------------------
//
// The bridge turns the model about the bed's axes, about X, then Y, then Z (R = Rz · Ry · Rx), then sets it down on
// the bed and centres it. The view keeps the turn as a quaternion [x, y, z, w] in the bed's frame (Z up) and sends its
// angles.

export type Quat = readonly [number, number, number, number];
export type Vec3 = readonly [number, number, number];
export type Axis = 'x' | 'y' | 'z';

export const IDENTITY: Quat = [0, 0, 0, 1];
export const TURN_STEPS = [15, 30, 45, 90] as const;

export function quatMultiply(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return normalize([
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]);
}

function normalize(q: Quat): Quat {
  const length = Math.hypot(...q) || 1;
  return [q[0] / length, q[1] / length, q[2] / length, q[3] / length];
}

export function quatFromAxis(axis: Axis, degrees: number): Quat {
  const half = (degrees * Math.PI) / 360;
  const s = Math.sin(half);
  return [axis === 'x' ? s : 0, axis === 'y' ? s : 0, axis === 'z' ? s : 0, Math.cos(half)];
}

/** The shortest turn that takes the unit vector `from` to the unit vector `to`. */
export function quatFromUnitVectors(from: Vec3, to: Vec3): Quat {
  const dot = from[0] * to[0] + from[1] * to[1] + from[2] * to[2];
  if (dot < -0.999999) {
    // Opposite: half a turn about any axis at right angles to `from`.
    const axis: Vec3 = Math.abs(from[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0];
    const c: Vec3 = [
      from[1] * axis[2] - from[2] * axis[1],
      from[2] * axis[0] - from[0] * axis[2],
      from[0] * axis[1] - from[1] * axis[0],
    ];
    return normalize([c[0], c[1], c[2], 0]);
  }
  return normalize([
    from[1] * to[2] - from[2] * to[1],
    from[2] * to[0] - from[0] * to[2],
    from[0] * to[1] - from[1] * to[0],
    1 + dot,
  ]);
}

export function rotateVector(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  // v' = v + 2w(q×v) + 2q×(q×v)
  const cx = y * v[2] - z * v[1];
  const cy = z * v[0] - x * v[2];
  const cz = x * v[1] - y * v[0];
  return [
    v[0] + 2 * (w * cx + y * cz - z * cy),
    v[1] + 2 * (w * cy + z * cx - x * cz),
    v[2] + 2 * (w * cz + x * cy - y * cx),
  ];
}

/** Turns the model about an axis of the bed (after the turn it has). */
export function turnModel(q: Quat, axis: Axis, degrees: number): Quat {
  return quatMultiply(quatFromAxis(axis, degrees), q);
}

/** Lays the model on a face: the face's normal (in the model's own frame) then points straight down. */
export function layOnFace(q: Quat, normal: Vec3): Quat {
  return quatMultiply(quatFromUnitVectors(rotateVector(q, normal), [0, 0, -1]), q);
}

const round = (degrees: number) => {
  const r = Math.round(degrees * 100) / 100;
  return Object.is(r, -0) || Math.abs(r) < 0.005 ? 0 : r;
};

/** The angles the bridge takes for the turn `q`: R = Rz(z) · Ry(y) · Rx(x), in degrees, each within ±180. */
export function rotationOf(q: Quat): SlicingRotation {
  const [x, y, z, w] = q;
  const r00 = 1 - 2 * (y * y + z * z);
  const r10 = 2 * (x * y + z * w);
  const r20 = 2 * (x * z - y * w);
  const r21 = 2 * (y * z + x * w);
  const r22 = 1 - 2 * (x * x + y * y);
  const r01 = 2 * (x * y - z * w);
  const r11 = 1 - 2 * (x * x + z * z);
  const deg = 180 / Math.PI;
  const sinY = Math.max(-1, Math.min(1, -r20));
  if (Math.abs(sinY) > 0.999999) {
    // Straight up or down: X and Z turn about the same line; all of it goes to Z.
    return { x: 0, y: round(Math.asin(sinY) * deg), z: round(Math.atan2(-r01, r11) * deg) };
  }
  return {
    x: round(Math.atan2(r21, r22) * deg),
    y: round(Math.asin(sinY) * deg),
    z: round(Math.atan2(r10, r00) * deg),
  };
}

/** The turn of a slicing's angles (to start again from what was sliced). */
export function quatOfRotation(rotation: SlicingRotation): Quat {
  return quatMultiply(
    quatFromAxis('z', rotation.z),
    quatMultiply(quatFromAxis('y', rotation.y), quatFromAxis('x', rotation.x)),
  );
}

export const isTurned = (q: Quat): boolean => {
  const r = rotationOf(q);
  return r.x !== 0 || r.y !== 0 || r.z !== 0;
};

// --- A slicing's state ---------------------------------------------------------------------------------------------

export const isActiveSlicing = (status: string): boolean =>
  (ACTIVE_SLICING_STATUSES as readonly string[]).includes(status);

/**
 * The slicing of this file to show when the view opens: one under way, else the one the address names, else the
 * newest result whose job is still in the queue (so that "Print now" again shows it rather than slicing twice). With
 * `plate` only of that plate of the project.
 */
export function slicingToResume(
  slicings: readonly Slicing[],
  fileId: number,
  namedId: string | null,
  plate: number | null = null,
): Slicing | null {
  const ofFile = slicings.filter(
    (s) => s.file_id === fileId && (plate === null || (s.plate ?? null) === plate),
  );
  return (
    ofFile.find((s) => isActiveSlicing(s.status)) ??
    ofFile.find((s) => s.id === namedId) ??
    ofFile.find((s) => s.status === 'done' && s.job_id !== null) ??
    null
  );
}

/** The newest result of each plate of this file whose job is still in the queue; an STL's under `null`. */
export function resultsByPlate(slicings: readonly Slicing[], fileId: number): Map<number | null, Slicing> {
  const results = new Map<number | null, Slicing>();
  for (const slicing of slicings) {
    const plate = slicing.plate ?? null;
    if (slicing.file_id !== fileId || slicing.status !== 'done' || slicing.job_id === null) continue;
    if (!results.has(plate)) results.set(plate, slicing);
  }
  return results;
}

/** The plate to go on with after `plate`: the next one without a result, from the start again behind the last. */
export function nextPlate(
  plates: readonly { number: number }[],
  plate: number,
  sliced: { has: (plate: number) => boolean },
): number | null {
  const at = plates.findIndex((entry) => entry.number === plate);
  const rest = [...plates.slice(at + 1), ...plates.slice(0, Math.max(0, at))];
  return rest.find((entry) => !sliced.has(entry.number))?.number ?? null;
}

/** A job that waits in the queue on hold, never released: the only kind a new slicing may replace. */
export const isHeldJob = (job: { status: string; on_hold: boolean }): boolean =>
  job.on_hold && job.status === 'QUEUED';

/** The three steps the progress shows, and where a slicing is among them. */
export const PROGRESS_STEPS: readonly SlicingStatus[] = ['fetching', 'slicing', 'importing'];

export function stepState(step: SlicingStatus, status: string): 'done' | 'running' | 'waiting' {
  const at = PROGRESS_STEPS.indexOf(status as SlicingStatus);
  const index = PROGRESS_STEPS.indexOf(step);
  if (status === 'done' || (at >= 0 && index < at)) return 'done';
  return index === at ? 'running' : 'waiting';
}

/** Seconds since `since` (never below 0: the clocks of the bridge and this device may differ a little). */
export function secondsSince(since: string, now: number): number {
  const start = Date.parse(since);
  return Number.isNaN(start) ? 0 : Math.max(0, Math.floor((now - start) / 1000));
}

/** "0:38", "12:05", "1:02:03". */
export function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

// --- The printer, as the header shows it ----------------------------------------------------------------------------

/**
 * The printer in one word for the header: off (the plug says so), offline (not reachable), busy (a print runs or is
 * paused) or ready; `null` before the first snapshot. Starting the printer from here is a later work package (AP-62).
 */
export type PrinterReadiness = 'ready' | 'busy' | 'off' | 'offline';

export function printerReadiness(
  snapshot: { connection: { reachable: boolean }; state: string } | undefined,
  poweredOff: boolean,
): PrinterReadiness | null {
  if (!snapshot) return null;
  if (poweredOff) return 'off';
  if (!snapshot.connection.reachable) return 'offline';
  return snapshot.state === 'printing' || snapshot.state === 'preparing' || snapshot.state === 'paused'
    ? 'busy'
    : 'ready';
}
