// Kategorien: Konstanten und Logik rund um die Kategorie-Definitionen aus der DB (Tabelle `categories`).
// Eine Kategorie legt die Felder im Formular, die Standard-Einheit und die Attribut-Chips der Card fest.
// Freie Attribute und Kategorien ohne Felder sind trotzdem jederzeit erlaubt.

import type { CategoryTemplate, FieldDef, ItemType } from './schemas';

export const DEFAULT_CATEGORY = 'Sonstiges';
export const FILAMENT_CATEGORY = 'Filament';
export const DEFAULT_UNIT = 'Stk';
export const UNIT_SUGGESTIONS = ['Stk', 'g', 'm', 'ml'] as const;
export const MAX_CATEGORY_FIELDS = 30;
export const MAX_SUMMARY_KEYS = 4;

/**
 * Feste Gewichtsfelder jeder Filament-Kategorie. Die Filament-Rechnung (`filament.ts`) hängt an diesen Keys,
 * deshalb stehen sie im Code und nicht in der DB.
 */
export const FILAMENT_WEIGHT_FIELDS: readonly FieldDef[] = [
  { key: 'nenngewicht_g', label: 'Nenngewicht (volle Spule)', kind: 'number', unit: 'g', default: 1000 },
  { key: 'leergewicht_g', label: 'Leergewicht Spule', kind: 'number', unit: 'g' },
  { key: 'bruttogewicht_g', label: 'Bruttogewicht (gewogen)', kind: 'number', unit: 'g' },
];
export const FILAMENT_WEIGHT_KEYS: readonly string[] = FILAMENT_WEIGHT_FIELDS.map((f) => f.key);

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
}

export function buildCategoryIndex(categories: readonly CategoryTemplate[]): CategoryIndex {
  const byName = new Map<string, CategoryTemplate>();
  const fields = new Map<string, FieldDef>();
  for (const category of categories) {
    byName.set(nameKey(category.name), category);
    for (const field of category.fields) if (!fields.has(field.key)) fields.set(field.key, field);
  }
  for (const field of FILAMENT_WEIGHT_FIELDS) if (!fields.has(field.key)) fields.set(field.key, field);
  return {
    list: categories,
    find: (name) => byName.get(nameKey(name)),
    knownField: (key) => fields.get(key),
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

// Gleiche Eingabe → gleiches Objekt, damit React-Abhängigkeiten stabil bleiben.
const withWeightsCache = new WeakMap<CategoryTemplate, CategoryTemplate>();

/** Filament-Kategorie samt fester Gewichtsfelder (eigene Felder zuerst). */
function withWeightFields(category: CategoryTemplate): CategoryTemplate {
  let result = withWeightsCache.get(category);
  if (!result) {
    const own = category.fields.filter((f) => !FILAMENT_WEIGHT_KEYS.includes(f.key));
    result = { ...category, unit: 'g', estimate: false, fields: [...own, ...FILAMENT_WEIGHT_FIELDS] };
    withWeightsCache.set(category, result);
  }
  return result;
}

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
  return withWeightFields(filament?.item_type === 'filament' ? filament : FALLBACK_FILAMENT);
}

/** Standard-Einheit für ein neues Teil: Filament immer g, sonst die der Kategorie oder Stk. */
export function defaultUnit(
  itemType: ItemType,
  category: Pick<CategoryTemplate, 'item_type' | 'unit'> | null | undefined,
): string {
  if (itemType === 'filament') return 'g';
  return category?.item_type === 'part' ? category.unit : DEFAULT_UNIT;
}

export interface CategoryIssue {
  /** Pfad wie im API-Fehler: `fields.2.key`, `fields.0.default`, `summary.1`. */
  path: string;
  message: string;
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
      issues.push({ path: `fields.${i}.key`, message: `Das Feld „${field.key}“ gibt es schon` });
    }
    keys.add(field.key);
    if (itemType === 'filament' && FILAMENT_WEIGHT_KEYS.includes(field.key)) {
      issues.push({ path: `fields.${i}.key`, message: `„${field.key}“ ist bei Filament fest eingebaut` });
    }
    const value = field.default;
    if (value === undefined) return;
    if (field.kind === 'number' && typeof value !== 'number') {
      issues.push({ path: `fields.${i}.default`, message: 'Vorbelegung muss eine Zahl sein' });
    } else if (field.kind === 'color' && !(typeof value === 'string' && HEX_PATTERN.test(value))) {
      issues.push({ path: `fields.${i}.default`, message: 'Vorbelegung als Farbwert wie #1A1A1A' });
    } else if ((field.kind === 'text' || field.kind === 'select') && typeof value !== 'string') {
      issues.push({ path: `fields.${i}.default`, message: 'Vorbelegung muss Text sein' });
    }
  });
  const seen = new Set<string>();
  summary.forEach((key, i) => {
    if (!keys.has(key))
      issues.push({ path: `summary.${i}`, message: `„${key}“ ist kein Feld dieser Kategorie` });
    else if (seen.has(key))
      issues.push({ path: `summary.${i}`, message: `„${key}“ steht doppelt in der Liste` });
    seen.add(key);
  });
  return issues;
}
