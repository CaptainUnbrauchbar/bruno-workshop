// Categories: constants and logic around the category definitions from the database (table `categories`).
// A category sets the fields of the form, the default unit and the attribute chips of the card.
// Free attributes and categories without fields are still allowed at any time.

import type { Language } from '../i18n/core';
import { parseRange } from './range';
import type { CategoryTemplate, FieldDef, ItemType } from './schemas';
import { BAMBU_TRAY_UUID_KEY, FILAMENT_ID_KEY, FILAMENT_SPOOL_KEYS, NFC_UID_KEY } from './spoolFields';

// “Sonstiges” and “Werkzeug” are values in D1 and in the API (agents send them like that); only their display is translated.
export const DEFAULT_CATEGORY = 'Sonstiges';
export const FILAMENT_CATEGORY = 'Filament';
export const TOOL_CATEGORY = 'Werkzeug';

/** Built-in fallback category for an item kind when none is given or its category is deleted. */
export function defaultCategory(itemType: ItemType): string {
  if (itemType === 'filament') return FILAMENT_CATEGORY;
  if (itemType === 'tool') return TOOL_CATEGORY;
  return DEFAULT_CATEGORY;
}
/** Unit of the built-in category “Sonstiges”, in case it has to be created anew. */
export const DEFAULT_UNIT = 'Stk';
/** Unit of new parts and of categories without one of their own, per language. */
export const DEFAULT_UNITS: Record<Language, string> = { en: 'pcs', de: 'Stk' };
export const unitSuggestions = (lang: Language) => [DEFAULT_UNITS[lang], 'g', 'm', 'ml'];
export const MAX_CATEGORY_FIELDS = 30;
export const MAX_SUMMARY_KEYS = 4;

/**
 * Fixed weight fields of every filament category. The filament calculation (`filament.ts`) depends on these keys,
 * so they are in the code and not in the database – and their labels follow the language.
 */
export const FILAMENT_WEIGHT_KEYS: readonly string[] = ['nenngewicht_g', 'leergewicht_g', 'bruttogewicht_g'];

const FILAMENT_WEIGHT_LABELS: Record<Language, [nenn: string, leer: string, brutto: string]> = {
  en: ['Nominal weight (full spool)', 'Empty spool weight', 'Gross weight (weighed)'],
  de: ['Nenngewicht (volle Spule)', 'Leergewicht Spule', 'Bruttogewicht (gewogen)'],
};

const weightFieldsCache = new Map<Language, readonly FieldDef[]>();

export function filamentWeightFields(lang: Language): readonly FieldDef[] {
  let fields = weightFieldsCache.get(lang);
  if (!fields) {
    const [nenn, leer, brutto] = FILAMENT_WEIGHT_LABELS[lang];
    fields = [
      { key: 'nenngewicht_g', label: nenn, kind: 'number', unit: 'g', default: 1000 },
      { key: 'leergewicht_g', label: leer, kind: 'number', unit: 'g' },
      { key: 'bruttogewicht_g', label: brutto, kind: 'number', unit: 'g' },
    ];
    weightFieldsCache.set(lang, fields);
  }
  return fields;
}

const FILAMENT_SPOOL_LABELS: Record<Language, [nfc: string, tray: string, filamentId: string]> = {
  en: ['NFC tag UID', 'Bambu spool ID', 'Bambu filament ID'],
  de: ['NFC-Tag-UID', 'Bambu-Spulen-ID', 'Bambu-Filament-ID'],
};

const spoolFieldsCache = new Map<Language, readonly FieldDef[]>();

/** Fixed spool fields of every filament category (rules in `spoolFields.ts`), labels in the language. */
export function filamentSpoolFields(lang: Language): readonly FieldDef[] {
  let fields = spoolFieldsCache.get(lang);
  if (!fields) {
    const [nfc, tray, filamentId] = FILAMENT_SPOOL_LABELS[lang];
    fields = [
      { key: NFC_UID_KEY, label: nfc, kind: 'text' },
      { key: BAMBU_TRAY_UUID_KEY, label: tray, kind: 'text' },
      { key: FILAMENT_ID_KEY, label: filamentId, kind: 'text' },
    ];
    spoolFieldsCache.set(lang, fields);
  }
  return fields;
}

/** All fields fixed in the code for filament: the weights and the spool fields. */
export const FILAMENT_BUILTIN_KEYS: readonly string[] = [...FILAMENT_WEIGHT_KEYS, ...FILAMENT_SPOOL_KEYS];

const HEX_PATTERN = /^#[0-9a-f]{6}$/i;

function nameKey(name: string): string {
  return name.trim().toLowerCase();
}

/** Same category name (ignoring upper/lower case and leading/trailing whitespace)? */
export function sameCategory(a: string, b: string): boolean {
  return nameKey(a) === nameKey(b);
}

/** “Filament”, “Werkzeug” and “Sonstiges” cannot be renamed or deleted (the default for new/orphaned items). */
export function isProtectedCategory(name: string): boolean {
  return (
    sameCategory(name, DEFAULT_CATEGORY) ||
    sameCategory(name, FILAMENT_CATEGORY) ||
    sameCategory(name, TOOL_CATEGORY)
  );
}

/** Quick access to the categories by name and to known field definitions by key. */
export interface CategoryIndex {
  readonly list: readonly CategoryTemplate[];
  find(name: string): CategoryTemplate | undefined;
  /** Field definition for a key from any category (the first wins), e.g. for free attributes. */
  knownField(key: string): FieldDef | undefined;
  /**
   * Filament category with the fixed weight and spool fields in the language of the index (its own fields first,
   * then the weights, then the spool fields).
   */
  withWeightFields(category: CategoryTemplate): CategoryTemplate;
}

/** `lang` only decides the labels of the fixed filament weight and spool fields. */
export function buildCategoryIndex(categories: readonly CategoryTemplate[], lang: Language): CategoryIndex {
  const builtinFields = [...filamentWeightFields(lang), ...filamentSpoolFields(lang)];
  const byName = new Map<string, CategoryTemplate>();
  const fields = new Map<string, FieldDef>();
  for (const category of categories) {
    byName.set(nameKey(category.name), category);
    for (const field of category.fields) {
      if (!fields.has(field.key) && !FILAMENT_BUILTIN_KEYS.includes(field.key)) fields.set(field.key, field);
    }
  }
  for (const field of builtinFields) fields.set(field.key, field);

  // Same input → same object, so that React dependencies stay stable.
  const withWeightsCache = new WeakMap<CategoryTemplate, CategoryTemplate>();
  return {
    list: categories,
    find: (name) => byName.get(nameKey(name)),
    knownField: (key) => fields.get(key),
    withWeightFields(category) {
      let result = withWeightsCache.get(category);
      if (!result) {
        const own = category.fields.filter((f) => !FILAMENT_BUILTIN_KEYS.includes(f.key));
        result = { ...category, unit: 'g', estimate: false, fields: [...own, ...builtinFields] };
        withWeightsCache.set(category, result);
      }
      return result;
    },
  };
}

const FALLBACK_FILAMENT: CategoryTemplate = {
  name: FILAMENT_CATEGORY,
  item_type: 'filament',
  unit: 'g',
  estimate: false,
  fields: [],
  summary: [],
};

/**
 * Category template for an item. Parts and tools: the category, if it matches that kind.
 * Filament: its own filament category, otherwise “Filament” – always with the weight and spool fields.
 */
export function templateForItem(
  index: CategoryIndex,
  itemType: ItemType,
  category: string,
): CategoryTemplate | undefined {
  const found = index.find(category);
  if (itemType !== 'filament') return found?.item_type === itemType ? found : undefined;
  const filament = found?.item_type === 'filament' ? found : index.find(FILAMENT_CATEGORY);
  return index.withWeightFields(filament?.item_type === 'filament' ? filament : FALLBACK_FILAMENT);
}

/** Default unit for a new item: always g for filament, otherwise that of the category or of the language. */
export function defaultUnit(
  itemType: ItemType,
  category: Pick<CategoryTemplate, 'item_type' | 'unit'> | null | undefined,
  lang: Language,
): string {
  if (itemType === 'filament') return 'g';
  return category?.item_type === itemType ? category.unit : DEFAULT_UNITS[lang];
}

export type CategoryIssueCode =
  | 'duplicate_field'
  | 'builtin_weight_field'
  | 'builtin_spool_field'
  | 'default_not_number'
  | 'default_not_range'
  | 'default_not_color'
  | 'default_not_text'
  | 'summary_not_field'
  | 'summary_duplicate';

/** Problem of a category as a code; the catalog supplies the text (`categoryIssue` in i18n/api). */
export interface CategoryIssue {
  /** Path as in the API error: `fields.2.key`, `fields.0.default`, `summary.1`. */
  path: string;
  code: CategoryIssueCode;
  /** The field key concerned, if the text names it. */
  key?: string;
}

/** Checks the fields and card chips of a category beyond what the schema checks per field. */
export function categoryIssues(
  itemType: ItemType,
  fields: readonly FieldDef[],
  summary: readonly string[],
): CategoryIssue[] {
  const issues: CategoryIssue[] = [];
  const keys = new Set<string>();
  fields.forEach((field, i) => {
    if (keys.has(field.key)) {
      issues.push({ path: `fields.${i}.key`, code: 'duplicate_field', key: field.key });
    }
    keys.add(field.key);
    if (itemType === 'filament' && FILAMENT_WEIGHT_KEYS.includes(field.key)) {
      issues.push({ path: `fields.${i}.key`, code: 'builtin_weight_field', key: field.key });
    }
    // Spool fields belong to filament only, so a part category cannot have them either.
    if (FILAMENT_SPOOL_KEYS.includes(field.key)) {
      issues.push({ path: `fields.${i}.key`, code: 'builtin_spool_field', key: field.key });
    }
    const value = field.default;
    if (value === undefined) return;
    if (field.kind === 'number' && typeof value !== 'number') {
      issues.push({ path: `fields.${i}.default`, code: 'default_not_number' });
    } else if (
      field.kind === 'range' &&
      (typeof value === 'boolean' || parseRange(value, field.unit) === null)
    ) {
      issues.push({ path: `fields.${i}.default`, code: 'default_not_range' });
    } else if (field.kind === 'color' && !(typeof value === 'string' && HEX_PATTERN.test(value))) {
      issues.push({ path: `fields.${i}.default`, code: 'default_not_color' });
    } else if ((field.kind === 'text' || field.kind === 'select') && typeof value !== 'string') {
      issues.push({ path: `fields.${i}.default`, code: 'default_not_text' });
    }
  });
  const seen = new Set<string>();
  summary.forEach((key, i) => {
    if (!keys.has(key)) issues.push({ path: `summary.${i}`, code: 'summary_not_field', key });
    else if (seen.has(key)) issues.push({ path: `summary.${i}`, code: 'summary_duplicate', key });
    seen.add(key);
  });
  return issues;
}
