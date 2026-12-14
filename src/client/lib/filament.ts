// DOM-free logic of the filament selection: determine the price per kg, estimate consumption and cost of a request,
// prepare spools for the selection list.

import {
  DEFAULT_DENSITY,
  MATERIALS,
  estimateCost,
  estimateGrams,
  findMaterial,
  isBaseName,
  materialKey,
  type MaterialInfo,
  type MaterialKey,
  type Range,
} from '../../shared/filaments';
import type { JobFile, Spool } from '../../shared/schemas';

export interface PriceInfo {
  eurPerKg: number;
  /** Where the price comes from – for the hint in the UI. */
  source: 'spool' | 'inventory' | 'typical';
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] ?? null) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/** Price per kg: chosen spool → median of the spools of this material in stock → typical price. */
export function priceFor(material: MaterialInfo, spools: Spool[], selected: Spool | null): PriceInfo {
  if (selected?.price_per_kg != null) return { eurPerKg: selected.price_per_kg, source: 'spool' };
  const fromInventory = median(
    spools
      .filter((s) => findMaterial(s.material)?.key === material.key && s.price_per_kg != null)
      .map((s) => s.price_per_kg ?? 0),
  );
  if (fromInventory !== null) return { eurPerKg: fromInventory, source: 'inventory' };
  return { eurPerKg: material.typicalEurPerKg, source: 'typical' };
}

/**
 * Price per kg for a spool or, without a spool, for a material name. A spool without a price takes the price
 * of its own material; if that is not in the catalogue (e.g. PEEK), there is no price.
 */
export function priceOf(
  spools: Spool[],
  selected: Spool | null,
  materialName: string | null,
): PriceInfo | null {
  if (selected?.price_per_kg != null) return { eurPerKg: selected.price_per_kg, source: 'spool' };
  const material = findMaterial(selected ? selected.material : materialName);
  return material ? priceFor(material, spools, null) : null;
}

// ---------------------------------------------------------------------------------------------------------
// Material and colour selection from the stock
// ---------------------------------------------------------------------------------------------------------

/** One material button in the form. */
export interface MaterialOption {
  /** Value for `material` in the request, exactly as in the stock: “PETG”, “PETG Matte”, “PPA-CF”. */
  value: string;
  /**
   * Catalogue entry of the base material (description, density, typical price), so PETG for “PETG Matte”;
   * `null` for materials outside the catalogue.
   */
  info: MaterialInfo | null;
}

/** Basic selection without stock data: only the common materials, no fibre-reinforced ones and no blends. */
export const CATALOG_OPTIONS: MaterialOption[] = MATERIALS.filter((m) => m.basic).map((m) => ({
  value: m.key,
  info: m,
}));

/**
 * Label of a material button: exactly one catalogue material with its name from the dictionary (“TPU
 * (flexible)”); aliases, variants and unknown ones as in the stock.
 */
export function materialLabel(option: MaterialOption, names: Record<MaterialKey, { name: string }>): string {
  return option.info && materialKey(option.value) === materialKey(option.info.key)
    ? names[option.info.key].name
    : option.value;
}

/** A variant such as “PETG Matte” (own button, properties of the base material)? */
export const isVariant = (option: MaterialOption): boolean =>
  option.info !== null && !isBaseName(option.value, option.info);

/** Does the spool belong to this material? Exactly the same material value: “PETG Matte” is not “PETG”. */
export function spoolMatches(option: MaterialOption, spool: Spool): boolean {
  return spool.material !== null && materialKey(spool.material) === materialKey(option.value);
}

/**
 * Materials that are in stock, one button per material value: catalogue materials in catalogue order, the
 * base material before its variants (“PETG”, “PETG Matte”), then unknown ones (e.g. PEEK).
 */
export function stockMaterials(spools: Spool[]): MaterialOption[] {
  const names = new Map<string, string>();
  for (const spool of spools) {
    if (spool.material && !names.has(materialKey(spool.material)))
      names.set(materialKey(spool.material), spool.material);
  }
  return [...names.values()]
    .map((name): MaterialOption => {
      const info = findMaterial(name) ?? null;
      // Exactly the catalogue name: its spelling and label; aliases and variants as in the stock.
      const exact = info !== null && materialKey(name) === materialKey(info.key);
      return exact ? { value: info.key, info } : { value: name, info };
    })
    .sort((a, b) => {
      const rank = (o: MaterialOption) => (o.info ? MATERIALS.indexOf(o.info) : MATERIALS.length);
      return (
        rank(a) - rank(b) ||
        Number(isVariant(a)) - Number(isVariant(b)) ||
        a.value.localeCompare(b.value, 'de')
      );
    });
}

/** The button with exactly this material value, otherwise `null` (then the value counts as “Other”). */
export function matchOption(options: MaterialOption[], value: string): MaterialOption | null {
  const key = materialKey(value);
  if (!key) return null;
  return options.find((o) => materialKey(o.value) === key) ?? null;
}

export interface ColorOption {
  name: string;
  hex: string | null;
}

/** Colours in stock (only of the chosen material, otherwise all), without duplicates, alphabetical. */
export function stockColors(spools: Spool[], option: MaterialOption | null): ColorOption[] {
  const colors = new Map<string, ColorOption>();
  for (const spool of spools) {
    if (!spool.color_name || (option && !spoolMatches(option, spool))) continue;
    const key = spool.color_name.toLowerCase();
    if (!colors.has(key)) colors.set(key, { name: spool.color_name, hex: spool.color_hex });
  }
  return [...colors.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/**
 * Price per kg for a material button: median of the spools of exactly this material, otherwise as in `priceFor` via
 * the base material (stock, then typical price), `null` outside the catalogue.
 */
export function priceForOption(option: MaterialOption, spools: Spool[]): PriceInfo | null {
  const fromInventory = median(
    spools.filter((s) => spoolMatches(option, s) && s.price_per_kg != null).map((s) => s.price_per_kg ?? 0),
  );
  if (fromInventory !== null) return { eurPerKg: fromInventory, source: 'inventory' };
  return option.info ? priceFor(option.info, spools, null) : null;
}

export const densityForOption = (option: MaterialOption): number => option.info?.density ?? DEFAULT_DENSITY;

// ---------------------------------------------------------------------------------------------------------
// Selection list of the spools
// ---------------------------------------------------------------------------------------------------------

export interface SpoolGroup {
  /** `null` = spools without a material. */
  material: string | null;
  spools: Spool[];
}

/**
 * Spools grouped by material, in the order delivered (the server sorts by material and colour).
 * Spools without a material come last.
 */
export function groupSpools(spools: Spool[]): SpoolGroup[] {
  // Equal materials in one group (`materialKey`), the first spelling is shown.
  const groups = new Map<string | null, SpoolGroup>();
  for (const spool of spools) {
    const key = spool.material === null ? null : materialKey(spool.material);
    const group = groups.get(key);
    if (group) group.spools.push(spool);
    else groups.set(key, { material: spool.material, spools: [spool] });
  }
  return [...groups.values()].sort((a, b) => Number(a.material === null) - Number(b.material === null));
}

/** Sum of the volumes of all models (cm³); `null` if no model has a volume. */
export function totalVolume(volumes: (number | null | undefined)[]): number | null {
  const known = volumes.filter((v): v is number => typeof v === 'number' && v > 0);
  return known.length > 0 ? known.reduce((a, b) => a + b, 0) : null;
}

export function volumesOfFiles(files: JobFile[]): (number | null)[] {
  return files.filter((f) => f.kind === 'model' && !f.deleted_at).map((f) => f.volume_cm3);
}

export interface JobEstimate {
  grams: Range;
  /** `null` without a known price. */
  cost: Range | null;
}

/** Consumption (and with a price the cost) for `quantity` pieces of a model with `volumeCm3` (solid). */
export function estimateJob(
  volumeCm3: number,
  quantity: number,
  density: number,
  eurPerKg: number | null,
): JobEstimate {
  const one = estimateGrams(volumeCm3, density);
  const grams = { min: one.min * quantity, max: one.max * quantity };
  return { grams, cost: eurPerKg !== null ? estimateCost(grams, eurPerKg) : null };
}

/** Suggestion for marking as done: middle of the estimate, rounded to whole grams. */
export function suggestedGrams(estimate: JobEstimate | null): number | null {
  if (!estimate) return null;
  return Math.max(1, Math.round((estimate.grams.min + estimate.grams.max) / 2));
}

/** Colour of the spool, otherwise its name: "Black". */
export function spoolLabel(spool: Spool): string {
  return spool.color_name ?? spool.name;
}

/** Entry in the selection list: "Black · Prusament · 812 g". */
export function spoolOptionLabel(spool: Spool): string {
  return [spoolLabel(spool), spool.manufacturer, `${spool.remaining_g} g`].filter(Boolean).join(' · ');
}
