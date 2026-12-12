// DOM-freie Logik der Filamentauswahl: Preis je kg bestimmen, Verbrauch und Kosten eines Auftrags schätzen,
// Spulen für die Auswahlliste aufbereiten.

import {
  DEFAULT_DENSITY,
  MATERIALS,
  estimateCost,
  estimateGrams,
  findMaterial,
  type MaterialInfo,
  type Range,
} from '../../shared/filaments';
import type { JobFile, Spool } from '../../shared/schemas';

export interface PriceInfo {
  eurPerKg: number;
  /** Woher der Preis stammt – für den Hinweis in der Oberfläche. */
  source: 'spool' | 'inventory' | 'typical';
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] ?? null) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/** Preis je kg: gewählte Spule → Median der Spulen dieses Materials im Inventar → typischer Preis. */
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
 * Preis je kg für eine Spule oder, ohne Spule, für einen Materialnamen. Eine Spule ohne Preis nimmt den Preis
 * ihres eigenen Materials; ist das nicht im Katalog (z. B. PPA-CF), gibt es keinen Preis.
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
// Material- und Farbauswahl aus dem Vorrat
// ---------------------------------------------------------------------------------------------------------

/** Ein Material-Button im Formular. */
export interface MaterialOption {
  /** Wert für `material` im Auftrag, z. B. "PLA" oder "PPA-CF". */
  value: string;
  label: string;
  /** Katalogeintrag mit Beschreibung, Dichte und typischem Preis; `null` bei Materialien außerhalb des Katalogs. */
  info: MaterialInfo | null;
}

/** Alle Katalogmaterialien (ohne Inventar-App). */
export const CATALOG_OPTIONS: MaterialOption[] = MATERIALS.map((m) => ({
  value: m.key,
  label: m.name,
  info: m,
}));

/** Gehört die Spule zu diesem Material? Varianten wie „PLA+“ oder „PLA Silk“ zählen zum Grundmaterial. */
export function spoolMatches(option: MaterialOption, spool: Spool): boolean {
  if (!spool.material) return false;
  return option.info
    ? findMaterial(spool.material)?.key === option.info.key
    : spool.material.toLowerCase() === option.value.toLowerCase();
}

/** Materialien, die im Vorrat sind: Katalogmaterialien in Katalogreihenfolge, danach andere (z. B. PPA-CF). */
export function stockMaterials(spools: Spool[]): MaterialOption[] {
  const catalog = new Set<string>();
  const others = new Map<string, string>();
  for (const spool of spools) {
    if (!spool.material) continue;
    const info = findMaterial(spool.material);
    if (info) catalog.add(info.key);
    else if (!others.has(spool.material.toLowerCase()))
      others.set(spool.material.toLowerCase(), spool.material);
  }
  return [
    ...CATALOG_OPTIONS.filter((o) => o.info && catalog.has(o.info.key)),
    ...[...others.values()]
      .sort((a, b) => a.localeCompare(b, 'de'))
      .map((name) => ({ value: name, label: name, info: null })),
  ];
}

/** Der Button, der zu einem gespeicherten Materialwert gehört (auch für Varianten wie „PLA+“), sonst `null`. */
export function matchOption(options: MaterialOption[], value: string): MaterialOption | null {
  const key = value.trim().toLowerCase();
  if (!key) return null;
  const info = findMaterial(key);
  return options.find((o) => (o.info ? o.info.key === info?.key : o.value.toLowerCase() === key)) ?? null;
}

export interface ColorOption {
  name: string;
  hex: string | null;
}

/** Farben im Vorrat (nur des gewählten Materials, sonst alle), ohne Doppelte, alphabetisch. */
export function stockColors(spools: Spool[], option: MaterialOption | null): ColorOption[] {
  const colors = new Map<string, ColorOption>();
  for (const spool of spools) {
    if (!spool.color_name || (option && !spoolMatches(option, spool))) continue;
    const key = spool.color_name.toLowerCase();
    if (!colors.has(key)) colors.set(key, { name: spool.color_name, hex: spool.color_hex });
  }
  return [...colors.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/** Preis je kg für einen Material-Button: Katalog wie `priceFor`, sonst Median der passenden Spulen oder `null`. */
export function priceForOption(option: MaterialOption, spools: Spool[]): PriceInfo | null {
  if (option.info) return priceFor(option.info, spools, null);
  const fromInventory = median(
    spools.filter((s) => spoolMatches(option, s) && s.price_per_kg != null).map((s) => s.price_per_kg ?? 0),
  );
  return fromInventory !== null ? { eurPerKg: fromInventory, source: 'inventory' } : null;
}

export const densityForOption = (option: MaterialOption): number => option.info?.density ?? DEFAULT_DENSITY;

// ---------------------------------------------------------------------------------------------------------
// Auswahlliste der Spulen
// ---------------------------------------------------------------------------------------------------------

export interface SpoolGroup {
  material: string;
  spools: Spool[];
}

const NO_MATERIAL = 'Ohne Material';

/**
 * Spulen nach Material gruppiert, Reihenfolge wie geliefert (der Server sortiert nach Material und Farbe).
 * Spulen ohne Material kommen ans Ende.
 */
export function groupSpools(spools: Spool[]): SpoolGroup[] {
  const groups = new Map<string, Spool[]>();
  for (const spool of spools) {
    const key = spool.material ?? NO_MATERIAL;
    groups.set(key, [...(groups.get(key) ?? []), spool]);
  }
  return [...groups]
    .map(([material, list]) => ({ material, spools: list }))
    .sort((a, b) => Number(a.material === NO_MATERIAL) - Number(b.material === NO_MATERIAL));
}

/** Summe der Volumen aller Modelle (cm³); `null`, wenn kein Modell ein Volumen hat. */
export function totalVolume(volumes: (number | null | undefined)[]): number | null {
  const known = volumes.filter((v): v is number => typeof v === 'number' && v > 0);
  return known.length > 0 ? known.reduce((a, b) => a + b, 0) : null;
}

export function volumesOfFiles(files: JobFile[]): (number | null)[] {
  return files.filter((f) => f.kind === 'model' && !f.deleted_at).map((f) => f.volume_cm3);
}

export interface JobEstimate {
  grams: Range;
  /** `null` ohne bekannten Preis. */
  cost: Range | null;
}

/** Verbrauch (und mit Preis die Kosten) für `quantity` Stück eines Modells mit `volumeCm3` (massiv). */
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

/** Vorschlag für das Fertigmelden: Mitte der Schätzung, auf ganze Gramm. */
export function suggestedGrams(estimate: JobEstimate | null): number | null {
  if (!estimate) return null;
  return Math.max(1, Math.round((estimate.grams.min + estimate.grams.max) / 2));
}

/** Farbe der Spule, sonst ihr Name: "Schwarz". */
export function spoolLabel(spool: Spool): string {
  return spool.color_name ?? spool.name;
}

/** Eintrag in der Auswahlliste: "Schwarz · Prusament · 812 g". */
export function spoolOptionLabel(spool: Spool): string {
  return [spoolLabel(spool), spool.manufacturer, `${spool.remaining_g} g`].filter(Boolean).join(' · ');
}
