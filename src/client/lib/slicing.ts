// The logic of the slicing view (AP-61), DOM-free: the profiles by their facets (layer height × speed × tree
// supports) and the owner's own ones, the spools to slice for, the turn of the model as the bridge takes it, and the
// state of a slicing. The view is pages/SlicingPage.tsx.

import type { BridgeFilamentTarget, BridgeSlot } from '../../shared/bridge';
import type { Slicing, SlicingProfile, SlicingRotation } from '../../shared/bridgeSlicing';
import {
  ACTIVE_SLICING_STATUSES,
  SLICING_PROFILE_QUALITIES,
  type SlicingProfileQuality,
  type SlicingStatus,
} from '../../shared/slicing';
import { isExternalSlot, swatchColor } from './slots';

// --- Profiles ---------------------------------------------------------------------------------------------------

export type SpeedFacet = 'high_quality' | 'standard';
export const SPEED_FACETS: readonly SpeedFacet[] = ['standard', 'high_quality'];
/** The plain word of a layer height in the name of OrcaSlicer's presets: `0.20mm Standard`, `0.16mm Fine`. */
export type QualityWord = SlicingProfileQuality;

export interface ProfileFacets {
  layerMm: number | null;
  speed: SpeedFacet | null;
  supports: boolean;
}

/** The speed of a profile: the bridge's `speed` when it says one; else (an older bridge, or `null`) the name says it
 * (`… - High Quality speed`), or the system preset it inherits (`0.20mm High Quality @BBL P2S`); `null` when none
 * does. */
export function speedOf(profile: SlicingProfile): SpeedFacet | null {
  const given = SPEED_FACETS.find((speed) => speed === profile.speed);
  if (given) return given;
  if (/-\s*high quality speed/i.test(profile.name)) return 'high_quality';
  if (/-\s*standard speed/i.test(profile.name)) return 'standard';
  const inherits = profile.inherits ?? '';
  if (/high quality @/i.test(inherits)) return 'high_quality';
  if (/standard @/i.test(inherits)) return 'standard';
  return null;
}

/** Whether a profile makes tree supports, the third facet: the bridge's `tree_supports`, else `supports`. */
export const treeSupportsOf = (profile: SlicingProfile): boolean => profile.tree_supports ?? profile.supports;

export function facetsOf(profile: SlicingProfile): ProfileFacets {
  return { layerMm: profile.layer_height_mm, speed: speedOf(profile), supports: treeSupportsOf(profile) };
}

const WORDS: Record<string, QualityWord> = {
  'extra fine': 'extra_fine',
  fine: 'fine',
  optimal: 'optimal',
  standard: 'standard',
  draft: 'draft',
  'extra draft': 'extra_draft',
};

/** The word of a profile's layer height: the bridge's `quality` when it says one, else read from the name. */
export function qualityOf(profile: SlicingProfile): QualityWord | null {
  const given = profile.quality;
  const known = SLICING_PROFILE_QUALITIES.find((word) => word === given);
  if (known) return known;
  return qualityWordOf(profile.name);
}

/** The word after the layer height in a preset's name (`0.16mm Fine - …` → `fine`), or `null`. */
export function qualityWordOf(name: string): QualityWord | null {
  const match = /^\s*\d+(?:\.\d+)?\s*mm\s+([a-z ]+?)(?:\s*[-@,(]|$)/i.exec(name);
  return match ? (WORDS[match[1]!.trim().toLowerCase()] ?? null) : null;
}

const sameMm = (a: number | null, b: number | null) => a !== null && b !== null && Math.abs(a - b) < 0.001;
const isServer = (profile: SlicingProfile) => profile.source === 'server';

export interface FacetGrid {
  /** The layer heights the server's presets offer, finest first, with their word. */
  layers: { mm: number; word: QualityWord | null }[];
  speeds: SpeedFacet[];
  /** Some preset of the server generates supports and some does not: the toggle is offered. */
  supportsToggle: boolean;
}

/** The facets of the server's presets: the three rows of the profile sheet. */
export function facetGrid(profiles: readonly SlicingProfile[]): FacetGrid {
  const layers: FacetGrid['layers'] = [];
  const speeds = new Set<SpeedFacet>();
  let withSupports = false;
  let without = false;
  for (const profile of profiles.filter(isServer)) {
    const { layerMm, speed, supports } = facetsOf(profile);
    if (layerMm === null || speed === null) continue;
    if (!layers.some((l) => sameMm(l.mm, layerMm))) layers.push({ mm: layerMm, word: qualityOf(profile) });
    speeds.add(speed);
    if (supports) withSupports = true;
    else without = true;
  }
  layers.sort((a, b) => a.mm - b.mm);
  return {
    layers,
    speeds: SPEED_FACETS.filter((speed) => speeds.has(speed)),
    supportsToggle: withSupports && without,
  };
}

/** The server's preset of these facets; `null` when it has none. */
export function facetProfile(
  profiles: readonly SlicingProfile[],
  facets: ProfileFacets,
): SlicingProfile | null {
  return (
    profiles.find((profile) => {
      if (!isServer(profile)) return false;
      const own = facetsOf(profile);
      return (
        sameMm(own.layerMm, facets.layerMm) && own.speed === facets.speed && own.supports === facets.supports
      );
    }) ?? null
  );
}

/** The facets to show for a server preset; for any other the closest server facets (the sheet's starting point). */
export function facetsFor(
  profiles: readonly SlicingProfile[],
  profile: SlicingProfile | null,
): ProfileFacets {
  const grid = facetGrid(profiles);
  const fallback: ProfileFacets = {
    layerMm: grid.layers.find((l) => sameMm(l.mm, 0.2))?.mm ?? grid.layers[0]?.mm ?? null,
    speed: grid.speeds.includes('high_quality') ? 'high_quality' : (grid.speeds[0] ?? null),
    supports: true,
  };
  if (!profile) return fallback;
  const own = facetsOf(profile);
  return {
    layerMm: grid.layers.some((l) => sameMm(l.mm, own.layerMm)) ? own.layerMm : fallback.layerMm,
    speed: own.speed !== null && grid.speeds.includes(own.speed) ? own.speed : fallback.speed,
    supports: own.supports,
  };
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
  option: SpoolOption | null | undefined,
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
 * newest result whose job is still in the queue (so that "Print now" again shows it rather than slicing twice).
 */
export function slicingToResume(
  slicings: readonly Slicing[],
  fileId: number,
  namedId: string | null,
): Slicing | null {
  const ofFile = slicings.filter((s) => s.file_id === fileId);
  return (
    ofFile.find((s) => isActiveSlicing(s.status)) ??
    ofFile.find((s) => s.id === namedId) ??
    ofFile.find((s) => s.status === 'done' && s.job_id !== null) ??
    null
  );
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
