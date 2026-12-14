// Kategorien: Konstanten und Logik rund um die Kategorie-Definitionen aus der DB (Tabelle `categories`).
// Eine Kategorie legt die Felder im Formular, die Standard-Einheit und die Attribut-Chips der Card fest.
// Freie Attribute und Kategorien ohne Felder sind trotzdem jederzeit erlaubt.

import type { Language } from '../i18n/core';
import type { CategoryTemplate, FieldDef, ItemType } from './schemas';

// „Sonstiges“ ist ein Wert in D1 und in der API (Agenten schicken ihn so); übersetzt wird nur die Anzeige.
export const DEFAULT_CATEGORY = 'Sonstiges';
export const FILAMENT_CATEGORY = 'Filament';
/** Einheit der eingebauten Kategorie „Sonstiges“, falls sie neu angelegt werden muss. */
export const DEFAULT_UNIT = 'Stk';
/** Einheit neuer Teile und Kategorien ohne eigene, je Sprache. */
export const DEFAULT_UNITS: Record<Language, string> = { en: 'pcs', de: 'Stk' };
export const unitSuggestions = (lang: Language) => [DEFAULT_UNITS[lang], 'g', 'm', 'ml'];
export const MAX_CATEGORY_FIELDS = 30;
export const MAX_SUMMARY_KEYS = 4;

/**
 * Feste Gewichtsfelder jeder Filament-Kategorie. Die Filament-Rechnung (`filament.ts`) hängt an diesen Keys,
 * deshalb stehen sie im Code und nicht in der DB – und ihre Beschriftung folgt der Sprache.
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

const HEX_PATTERN = /^#[0-9a-f]{6}$/i;

function nameKey(name: string): string {
  return name.trim().toLowerCase();
}

/** Gleicher Kategoriename (ohne Beachtung von Groß-/Kleinschreibung und Rand-Leerzeichen)? */
export function sameCategory(a: string, b: string): boolean {
  return nameKey(a) === nameKey(b);
}

/** „Filament“ und „Sonstiges“ lassen sich nicht umbenennen oder löschen (Standard für neue/verwaiste Teile). */
export function isProtectedCategory(name: string): boolean {
  return sameCategory(name, DEFAULT_CATEGORY) || sameCategory(name, FILAMENT_CATEGORY);
}

/** Schneller Zugriff auf die Kategorien nach Name und auf bekannte Felddefinitionen nach Key. */
export interface CategoryIndex {
  readonly list: readonly CategoryTemplate[];
  find(name: string): CategoryTemplate | undefined;
  /** Felddefinition zu einem Key aus irgendeiner Kategorie (erste gewinnt), z. B. für freie Attribute. */
  knownField(key: string): FieldDef | undefined;
  /** Filament-Kategorie samt fester Gewichtsfelder in der Sprache des Index (eigene Felder zuerst). */
  withWeightFields(category: CategoryTemplate): CategoryTemplate;
}

/** `lang` bestimmt nur die Beschriftung der festen Filament-Gewichtsfelder. */
export function buildCategoryIndex(categories: readonly CategoryTemplate[], lang: Language): CategoryIndex {
  const weightFields = filamentWeightFields(lang);
  const byName = new Map<string, CategoryTemplate>();
  const fields = new Map<string, FieldDef>();
  for (const category of categories) {
    byName.set(nameKey(category.name), category);
    for (const field of category.fields) {
      if (!fields.has(field.key) && !FILAMENT_WEIGHT_KEYS.includes(field.key)) fields.set(field.key, field);
    }
  }
  for (const field of weightFields) fields.set(field.key, field);

  // Gleiche Eingabe → gleiches Objekt, damit React-Abhängigkeiten stabil bleiben.
  const withWeightsCache = new WeakMap<CategoryTemplate, CategoryTemplate>();
  return {
    list: categories,
    find: (name) => byName.get(nameKey(name)),
    knownField: (key) => fields.get(key),
    withWeightFields(category) {
      let result = withWeightsCache.get(category);
      if (!result) {
        const own = category.fields.filter((f) => !FILAMENT_WEIGHT_KEYS.includes(f.key));
        result = { ...category, unit: 'g', estimate: false, fields: [...own, ...weightFields] };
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
 * Kategorie-Vorlage für ein Teil. Bauteile: die Kategorie, falls sie eine Bauteil-Kategorie ist.
 * Filament: die eigene Filament-Kategorie, sonst „Filament“ – immer mit den Gewichtsfeldern.
 */
export function templateForItem(
  index: CategoryIndex,
  itemType: ItemType,
  category: string,
): CategoryTemplate | undefined {
  const found = index.find(category);
  if (itemType === 'part') return found?.item_type === 'part' ? found : undefined;
  const filament = found?.item_type === 'filament' ? found : index.find(FILAMENT_CATEGORY);
  return index.withWeightFields(filament?.item_type === 'filament' ? filament : FALLBACK_FILAMENT);
}

/** Standard-Einheit für ein neues Teil: Filament immer g, sonst die der Kategorie oder die der Sprache. */
export function defaultUnit(
  itemType: ItemType,
  category: Pick<CategoryTemplate, 'item_type' | 'unit'> | null | undefined,
  lang: Language,
): string {
  if (itemType === 'filament') return 'g';
  return category?.item_type === 'part' ? category.unit : DEFAULT_UNITS[lang];
}

export type CategoryIssueCode =
  | 'duplicate_field'
  | 'builtin_weight_field'
  | 'default_not_number'
  | 'default_not_color'
  | 'default_not_text'
  | 'summary_not_field'
  | 'summary_duplicate';

/** Problem einer Kategorie als Code; den Text liefert das Wörterbuch (`categoryIssue` in i18n/api). */
export interface CategoryIssue {
  /** Pfad wie im API-Fehler: `fields.2.key`, `fields.0.default`, `summary.1`. */
  path: string;
  code: CategoryIssueCode;
  /** Betroffener Feldschlüssel, falls der Text ihn nennt. */
  key?: string;
}

/** Prüft Felder und Karten-Chips einer Kategorie über das hinaus, was das Schema je Feld prüft. */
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
    const value = field.default;
    if (value === undefined) return;
    if (field.kind === 'number' && typeof value !== 'number') {
      issues.push({ path: `fields.${i}.default`, code: 'default_not_number' });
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
