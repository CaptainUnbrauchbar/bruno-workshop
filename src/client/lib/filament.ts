// DOM-freie Logik der Filamentauswahl: Preis je kg bestimmen, Verbrauch und Kosten eines Auftrags schätzen,
// Spulen für die Auswahlliste aufbereiten.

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
 * ihres eigenen Materials; ist das nicht im Katalog (z. B. PEEK), gibt es keinen Preis.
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
  /** Wert für `material` im Auftrag, genau wie im Inventar: „PETG“, „PETG Matte“, „PPA-CF“. */
  value: string;
  /**
   * Katalogeintrag des Grundmaterials (Beschreibung, Dichte, typischer Preis), bei „PETG Matte“ also PETG;
   * `null` bei Materialien außerhalb des Katalogs.
   */
  info: MaterialInfo | null;
}

/** Grundauswahl ohne Inventar-App: nur die gängigen Materialien, keine Faserverstärkten und Mischungen. */
export const CATALOG_OPTIONS: MaterialOption[] = MATERIALS.filter((m) => m.basic).map((m) => ({
  value: m.key,
  info: m,
}));

/**
 * Beschriftung eines Material-Buttons: genau ein Katalogmaterial mit seinem Namen aus dem Wörterbuch („TPU
 * (flexibel)“), Aliasse, Varianten und Unbekannte so wie im Inventar.
 */
export function materialLabel(option: MaterialOption, names: Record<MaterialKey, { name: string }>): string {
  return option.info && materialKey(option.value) === materialKey(option.info.key)
    ? names[option.info.key].name
    : option.value;
}

/** Eine Variante wie „PETG Matte“ (eigener Button, Eigenschaften vom Grundmaterial)? */
export const isVariant = (option: MaterialOption): boolean =>
  option.info !== null && !isBaseName(option.value, option.info);

/** Gehört die Spule zu diesem Material? Genau derselbe Materialwert: „PETG Matte“ ist nicht „PETG“. */
export function spoolMatches(option: MaterialOption, spool: Spool): boolean {
  return spool.material !== null && materialKey(spool.material) === materialKey(option.value);
}

/**
 * Materialien, die im Vorrat sind, je Materialwert ein Button: Katalogmaterialien in Katalogreihenfolge, das
 * Grundmaterial vor seinen Varianten („PETG“, „PETG Matte“), danach Unbekannte (z. B. PEEK).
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
      // Genau der Katalogname: dessen Schreibweise und Bezeichnung; Aliasse und Varianten wie im Inventar.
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

/** Der Button mit genau diesem Materialwert, sonst `null` (dann gilt der Wert als „Anderes“). */
export function matchOption(options: MaterialOption[], value: string): MaterialOption | null {
  const key = materialKey(value);
  if (!key) return null;
  return options.find((o) => materialKey(o.value) === key) ?? null;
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

/**
 * Preis je kg für einen Material-Button: Median der Spulen genau dieses Materials, sonst wie `priceFor` über das
 * Grundmaterial (Inventar, dann typischer Preis), außerhalb des Katalogs `null`.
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
// Auswahlliste der Spulen
// ---------------------------------------------------------------------------------------------------------

export interface SpoolGroup {
  /** `null` = Spulen ohne Material. */
  material: string | null;
  spools: Spool[];
}

/**
 * Spulen nach Material gruppiert, Reihenfolge wie geliefert (der Server sortiert nach Material und Farbe).
 * Spulen ohne Material kommen ans Ende.
 */
export function groupSpools(spools: Spool[]): SpoolGroup[] {
  // Gleiche Materialien in einer Gruppe (`materialKey`), angezeigt wird die erste Schreibweise.
  const groups = new Map<string | null, SpoolGroup>();
  for (const spool of spools) {
    const key = spool.material === null ? null : materialKey(spool.material);
    const group = groups.get(key);
    if (group) group.spools.push(spool);
    else groups.set(key, { material: spool.material, spools: [spool] });
  }
  return [...groups.values()].sort((a, b) => Number(a.material === null) - Number(b.material === null));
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
