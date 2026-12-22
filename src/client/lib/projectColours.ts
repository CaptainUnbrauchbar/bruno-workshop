// The colours of a 3MF project and the filaments they are printed with (docs/SLICING_3MF.md in the umbrella repo,
// section 6), DOM-free: what can be chosen, a proposal for every colour, and what still keeps a print from being
// sliced. The bridge checks the same again and decides.

import type { BridgeFilamentChoice } from '../../shared/bridgeSlicing';
import type { ProjectFilament } from './project/types';

/** Something a colour can be printed with, as both slicing pages show it. */
export interface ColourFilament {
  /** Colours with the same key are one filament: nothing is purged between them. */
  key: string;
  choice: BridgeFilamentChoice;
  /** "PLA White", or the material. */
  name: string;
  /** The app's spool; `null` for a material, and for a slot the app has no spool for. */
  spoolId: number | null;
  /** The slot it is in ("A1"); `null` for one that lies on the shelf. */
  place: string | null;
  material: string | null;
  /** #RRGGBB */
  color: string | null;
  /** Grams left; `null` when not known. */
  grams: number | null;
}

/** Materials as the bridge tells them apart: by the name, whatever its case. */
export const materialKeyOf = (material: string | null): string | null =>
  material?.trim().toUpperCase() || null;

/** `#RRGGBB` in CIE Lab (D65), where a distance is about what an eye sees. */
function lab(hex: string): [number, number, number] | null {
  const digits = /^#([0-9A-Fa-f]{6})/.exec(hex)?.[1];
  if (!digits) return null;
  const [r, g, b] = [0, 2, 4].map((at) => {
    const value = Number.parseInt(digits.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const f = (value: number) =>
    value > 216 / 24389 ? Math.cbrt(value) : (value * 24389) / 27 / 116 + 16 / 116;
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** How different two colours look: 0 the same, about 100 black and white; a colour not known is far from all. */
export function colourDistance(a: string | null, b: string | null): number {
  const [first, second] = [a && lab(a), b && lab(b)];
  if (!first || !second) return UNKNOWN_DISTANCE;
  return Math.hypot(first[0] - second[0], first[1] - second[1], first[2] - second[2]);
}
const UNKNOWN_DISTANCE = 60;
/** A spool on the shelf is proposed only when its colour is nearer than one in the AMS by so much. */
const SHELF_PENALTY = 25;
/** The same filament for a second colour of the project only when no other is about as near. */
const AGAIN_PENALTY = 15;

/**
 * A filament for each of `colours`: the nearest colour, all of one material, spools in the AMS before others, each
 * filament once where there are enough, at most `max` different ones. The material is the `wished` one if there is
 * any of it, else the author's, else the one whose colours fit best. A colour is missing only without candidates.
 */
export function proposeFilaments(
  colours: readonly number[],
  filaments: readonly ProjectFilament[],
  candidates: readonly ColourFilament[],
  { max, wished = [] }: { max: number; wished?: readonly (string | null)[] },
): Map<number, ColourFilament> {
  const lookOf = (colour: number) => filaments[colour - 1]?.color ?? null;
  const materials = new Map<string | null, ColourFilament[]>();
  for (const candidate of candidates) {
    const key = materialKeyOf(candidate.material);
    materials.set(key, [...(materials.get(key) ?? []), candidate]);
  }
  const distance = (colour: number, candidate: ColourFilament) =>
    colourDistance(lookOf(colour), candidate.color) + (candidate.place === null ? SHELF_PENALTY : 0);
  const misfit = (own: readonly ColourFilament[]) =>
    colours.reduce((sum, colour) => sum + Math.min(...own.map((entry) => distance(colour, entry))), 0);

  const authors = colours.map((colour) => materialKeyOf(filaments[colour - 1]?.material ?? null));
  const named = wished.map(materialKeyOf).find((key) => key !== null && materials.has(key));
  // What is in the AMS counts more than what the author had.
  const loaded = candidates.some((entry) => entry.place !== null);
  const usable = [...materials].filter(([, own]) => !loaded || own.some((entry) => entry.place !== null));
  const chosen =
    (named !== undefined ? materials.get(named) : undefined) ??
    usable.find(([key]) => key !== null && authors.includes(key))?.[1] ??
    usable.sort(([, a], [, b]) => misfit(a) - misfit(b))[0]?.[1] ??
    [];

  const proposal = new Map<number, ColourFilament>();
  if (chosen.length === 0) return proposal;
  const open = new Set(colours);
  const used = new Set<string>();
  while (open.size > 0) {
    // The pair that fits best goes first, so that an exact colour keeps its spool.
    let best: { colour: number; candidate: ColourFilament; cost: number } | null = null;
    for (const colour of open) {
      for (const candidate of chosen) {
        const again = used.has(candidate.key);
        if (!again && used.size >= max) continue;
        const cost = distance(colour, candidate) + (again ? AGAIN_PENALTY : 0);
        if (!best || cost < best.cost) best = { colour, candidate, cost };
      }
    }
    if (!best) break;
    proposal.set(best.colour, best.candidate);
    used.add(best.candidate.key);
    open.delete(best.colour);
  }
  return proposal;
}

/** What keeps a choice of filaments from being sliced. */
export type ColourProblem =
  | { kind: 'missing'; colours: number[] }
  | { kind: 'materials'; materials: string[] }
  | { kind: 'too_many'; count: number; max: number };

export function colourProblems(
  colours: readonly number[],
  chosen: ReadonlyMap<number, ColourFilament>,
  max: number,
): ColourProblem[] {
  const problems: ColourProblem[] = [];
  const missing = colours.filter((colour) => !chosen.has(colour));
  if (missing.length > 0) problems.push({ kind: 'missing', colours: missing });
  const used = [
    ...new Map(
      colours.flatMap((colour) => chosen.get(colour) ?? []).map((entry) => [entry.key, entry]),
    ).values(),
  ];
  const materials = [...new Set(used.map((entry) => materialKeyOf(entry.material) ?? '?'))];
  if (materials.length > 1) problems.push({ kind: 'materials', materials });
  if (used.length > max) problems.push({ kind: 'too_many', count: used.length, max });
  return problems;
}

/** How many different filaments a choice takes. */
export const differentFilaments = (chosen: ReadonlyMap<number, ColourFilament>): number =>
  new Set([...chosen.values()].map((entry) => entry.key)).size;
