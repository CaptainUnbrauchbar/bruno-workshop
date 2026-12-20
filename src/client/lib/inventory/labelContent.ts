// What a printed label says: the title and the few facts that matter for each kind. DOM-free, so it is testable;
// LabelsPage only lays it out.

import type { CategoryIndex } from '../../../shared/inventory/categories';
import { displayRange } from '../../../shared/inventory/range';
import type { AttributeValue, Item, Location } from '../../../shared/inventory/schemas';
import { getT } from '../../i18n';
import { formatNumber } from '../format';
import { isValidHex, summaryChips } from './attributes';

export interface LabelSpec {
  label: string;
  value: string;
}

export interface LabelContent {
  /** Small line above the title: the parent locations of a location. */
  overline: string;
  title: string;
  /** Colour of a spool (`#rrggbb`), printed as a dot in front of the title. */
  swatch: string | null;
  /** Facts below the title, joined with “ · ”. */
  subtitle: string;
  /** Rows of a short label and a value (filament: nozzle, bed, spool). */
  specs: LabelSpec[];
}

const text = (value: AttributeValue | undefined): string =>
  typeof value === 'string' ? value.trim() : typeof value === 'number' ? formatNumber(value) : '';

/** 1000 → “1 kg”, 750 → “750 g”. */
function formatWeight(grams: number): string {
  return grams >= 1000 ? `${formatNumber(grams / 1000)} kg` : `${formatNumber(grams)} g`;
}

/**
 * Filament: the name as the title (it follows “Material [variant] Colour”, or is a deliberate exception), below it
 * whatever of material, variant and colour the name does not already say, then the manufacturer. The specs are
 * what is needed at the printer: temperatures, diameter and size of the spool.
 */
function filamentContent(item: Item): LabelContent {
  const t = getT().labels.specs;
  const a = item.attributes;
  const name = item.name.toLocaleLowerCase();
  const missing = [a.material, a.zusatz, a.farbe_name]
    .map(text)
    .filter((value) => value !== '' && !name.includes(value.toLocaleLowerCase()));
  const subtitle = [...missing, text(a.hersteller)].filter(Boolean).join(' · ');

  const specs: LabelSpec[] = [];
  for (const [key, label] of [
    ['temp_duese', t.nozzle],
    ['temp_bett', t.bed],
  ] as const) {
    const value = a[key];
    if (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) {
      specs.push({ label, value: displayRange(value, '°C', formatNumber) });
    }
  }
  const spool = [
    typeof a.durchmesser_mm === 'number' ? `${formatNumber(a.durchmesser_mm)} mm` : text(a.durchmesser_mm),
    typeof a.nenngewicht_g === 'number' && a.nenngewicht_g > 0 ? formatWeight(a.nenngewicht_g) : '',
  ].filter(Boolean);
  if (spool.length > 0) specs.push({ label: t.spool, value: spool.join(' · ') });

  const hex = typeof a.farbe_hex === 'string' && isValidHex(a.farbe_hex) ? a.farbe_hex.trim() : null;
  return { overline: '', title: item.name, swatch: hex, subtitle, specs };
}

export function itemLabelContent(index: CategoryIndex, item: Item): LabelContent {
  if (item.item_type === 'filament') return filamentContent(item);
  // Parts: the chips of the card, without those the name already contains (“M3” in “Zylinderkopf M3 × 10”).
  const name = item.name.toLocaleLowerCase();
  const chips = summaryChips(index, item, 4).filter((chip) => !name.includes(chip.toLocaleLowerCase()));
  return { overline: '', title: item.name, swatch: null, subtitle: chips.join(' · '), specs: [] };
}

/** Location: the parent path above its name, the notes below. */
export function locationLabelContent(location: Location): LabelContent {
  const parent = location.path.split(' › ').slice(0, -1).join(' › ');
  return {
    overline: parent,
    title: location.name,
    swatch: null,
    subtitle: location.notes?.trim() ?? '',
    specs: [],
  };
}

// Average advance of a bold sans-serif character in em, a little generous so that the estimate errs on the
// small side. Browsers on Windows do not hyphenate German, so a word wider than the column breaks anywhere.
const BOLD_CHAR_EM = 0.62;
const MM_PER_PT = 25.4 / 72;

/**
 * Font size in pt at which the longest word of `text` fits into `widthMm`: `basePt` if it fits, otherwise smaller,
 * but not below `minPt` (then the browser breaks the word).
 */
export function fitFontSize(text: string, widthMm: number, basePt: number, minPt: number): number {
  const longest = Math.max(0, ...text.split(/\s+/).map((word) => [...word].length));
  if (longest === 0) return basePt;
  const fitting = widthMm / (longest * BOLD_CHAR_EM * MM_PER_PT);
  return Math.max(minPt, Math.min(basePt, Math.floor(fitting * 2) / 2));
}

/**
 * Font size in pt at which `text` fits into `widthMm` as one line (it is never broken: a number): `basePt` if it
 * fits, otherwise smaller, but not below `minPt`.
 */
export function fitLineSize(text: string, widthMm: number, basePt: number, minPt: number): number {
  const length = [...text].length;
  if (length === 0) return basePt;
  const fitting = widthMm / (length * BOLD_CHAR_EM * MM_PER_PT);
  return Math.max(minPt, Math.min(basePt, Math.floor(fitting * 2) / 2));
}
