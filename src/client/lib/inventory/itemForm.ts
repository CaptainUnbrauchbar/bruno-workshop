// Zustand und Umwandlung des Teile-Formulars. Rein funktional, damit es ohne DOM testbar ist.

import {
  DEFAULT_CATEGORY,
  DEFAULT_UNITS,
  FILAMENT_CATEGORY,
  defaultUnit,
  sameCategory,
  templateForItem,
  type CategoryIndex,
} from '../../../shared/inventory/categories';
import { filamentName, numberAttribute } from '../../../shared/inventory/filament';
import { parseNumber } from '../../../shared/inventory/format';
import { PRICE_MAX } from '../../../shared/inventory/price';
import { SPOOL_BRANDS, spoolsFor } from '../../../shared/inventory/spools';
import type {
  AttributeValue,
  Attributes,
  CategoryTemplate,
  FieldDef,
  Item,
  ItemCreateInput,
  ItemPatch,
  ItemType,
  StockLevel,
} from '../../../shared/inventory/schemas';
import { getLanguage, getT } from '../../i18n';
import { coerceAttributeValue, isValidHex, normalizeAttributeKey } from './attributes';
import { compareText, toInputString } from '../format';

export interface ExtraAttribute {
  /** Stabile ID für React-Keys, unabhängig vom (editierbaren) Attribut-Key. */
  id: string;
  key: string;
  value: string;
}

export interface ItemFormState {
  item_type: ItemType;
  /** Getippter Name. Bei Filament mit `autoName` gilt stattdessen der gebaute (`effectiveName`). */
  name: string;
  /** Filament: Name folgt Material, Zusatz und Farbe, bis man ihn selbst ändert. */
  autoName: boolean;
  category: string;
  location_id: number | null;
  quantity: string;
  min_quantity: string;
  /** `null` = gezählt, sonst geschätzter Füllstand (nur Bauteile). */
  stock_level: StockLevel | null;
  /** Zählen/Schätzen folgt noch der Vorlage (bis man selbst umschaltet oder ein Teil bearbeitet). */
  autoStockMode: boolean;
  unit: string;
  /** Kaufpreis in Euro als Eingabetext: Bauteil je Einheit, Filament je Spule. Leer = unbekannt. */
  price: string;
  notes: string;
  /** Werte der Vorlagenfelder (als Text, wie im Eingabefeld). */
  fields: Record<string, string>;
  /** Freie Attribute außerhalb der Vorlage. */
  extras: ExtraAttribute[];
  /** Leergewicht, das aus der Spulenliste vorbelegt wurde (`null` = keins oder von Hand geändert). */
  autoSpoolWeight: string | null;
}

export type FormErrors = Partial<Record<string, string>>;

let extraCounter = 0;
export function newExtra(key = '', value = ''): ExtraAttribute {
  extraCounter += 1;
  return { id: `extra-${extraCounter}`, key, value };
}

function valueToInput(value: AttributeValue): string {
  if (typeof value === 'number') return toInputString(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return value;
}

export function templateFor(
  index: CategoryIndex,
  state: Pick<ItemFormState, 'item_type' | 'category'>,
): CategoryTemplate | undefined {
  return templateForItem(index, state.item_type, state.category);
}

/** Standard-Einheit für Art und Kategorie (Filament g, sonst die der Kategorie oder die der Sprache). */
function unitFor(index: CategoryIndex, item_type: ItemType, category: string): string {
  return defaultUnit(item_type, templateForItem(index, item_type, category), getLanguage());
}

/** Vorlagenfelder samt Standardwerten (z. B. Durchmesser 1,75 und Nenngewicht 1000 bei Filament). */
function defaultFieldValues(template: CategoryTemplate | undefined): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const field of template?.fields ?? []) {
    if (field.default !== undefined) fields[field.key] = valueToInput(field.default);
  }
  return fields;
}

/** Standard-Bestandsart einer Vorlage: Kleinteile (estimate) werden geschätzt, Rest gezählt. */
function defaultStockLevel(item_type: ItemType, template: CategoryTemplate | undefined): StockLevel | null {
  return item_type === 'part' && template?.estimate ? 'medium' : null;
}

export function emptyForm(
  index: CategoryIndex,
  options: { item_type?: ItemType; category?: string; location_id?: number | null } = {},
) {
  const item_type = options.item_type ?? 'part';
  const category = options.category ?? (item_type === 'filament' ? FILAMENT_CATEGORY : '');
  const template = templateForItem(index, item_type, category);
  const state: ItemFormState = {
    item_type,
    name: '',
    autoName: true,
    category,
    location_id: options.location_id ?? null,
    quantity: '',
    min_quantity: '',
    stock_level: defaultStockLevel(item_type, template),
    autoStockMode: true,
    unit: defaultUnit(item_type, template, getLanguage()),
    price: '',
    notes: '',
    fields: defaultFieldValues(template),
    extras: [],
    autoSpoolWeight: null,
  };
  return state;
}

/** Formular aus einem bestehenden Teil (Bearbeiten oder Duplizieren). */
export function itemToForm(index: CategoryIndex, item: Item): ItemFormState {
  const template = templateForItem(index, item.item_type, item.category);
  const templateKeys = new Set(template?.fields.map((f) => f.key));
  const fields: Record<string, string> = {};
  const extras: ExtraAttribute[] = [];
  for (const [key, value] of Object.entries(item.attributes)) {
    if (templateKeys.has(key)) fields[key] = valueToInput(value);
    else extras.push(newExtra(key, valueToInput(value)));
  }
  return {
    item_type: item.item_type,
    name: item.name,
    // Entspricht der Name der Regel, folgt er weiter (z. B. beim Duplizieren mit anderer Farbe).
    autoName: item.item_type === 'filament' && item.name === filamentName(item.attributes, getLanguage()),
    category: item.category,
    location_id: item.location_id,
    quantity: toInputString(item.quantity),
    min_quantity: item.min_quantity === null ? '' : toInputString(item.min_quantity),
    stock_level: item.stock_level,
    autoStockMode: false,
    unit: item.unit,
    price: item.price === null ? '' : toInputString(item.price),
    notes: item.notes ?? '',
    fields,
    extras,
    autoSpoolWeight: null,
  };
}

/**
 * Kategorie (und ggf. Typ) wechseln: Werte von Feldern, die die neue Vorlage nicht kennt, wandern zu den
 * freien Attributen statt zu verschwinden – außer unveränderte Standardwerte der alten Vorlage.
 * Neue Vorlagenfelder übernehmen passende freie Attribute.
 */
export function changeCategory(
  index: CategoryIndex,
  state: ItemFormState,
  category: string,
  item_type: ItemType = state.item_type,
): ItemFormState {
  const previousDefaults = defaultFieldValues(templateFor(index, state));
  const next = templateForItem(index, item_type, category);
  const nextKeys = new Set(next?.fields.map((f) => f.key));
  const fields: Record<string, string> = {};
  const extras: ExtraAttribute[] = [];

  for (const [key, value] of Object.entries(state.fields)) {
    if (nextKeys.has(key)) fields[key] = value;
    else if (value.trim() !== '' && value !== previousDefaults[key]) extras.push(newExtra(key, value));
  }
  for (const extra of state.extras) {
    const key = normalizeAttributeKey(extra.key);
    if (key && nextKeys.has(key) && !(key in fields)) fields[key] = extra.value;
    else extras.push(extra);
  }
  for (const [key, value] of Object.entries(defaultFieldValues(next))) {
    if (!(key in fields) || fields[key] === '') fields[key] = value;
  }

  // Einheit nur anpassen, wenn sie noch der Standard der alten Kategorie war.
  const oldDefault = unitFor(index, state.item_type, state.category);
  const unit =
    state.unit === oldDefault || state.unit === '' ? unitFor(index, item_type, category) : state.unit;
  const stock_level = state.autoStockMode
    ? item_type === 'part' && next?.estimate
      ? (state.stock_level ?? 'medium')
      : null
    : state.stock_level;
  return { ...state, item_type, category, fields, extras, unit, stock_level };
}

/** Umschalten Zählen/Schätzen durch den Nutzer – danach folgt der Modus nicht mehr der Vorlage. */
export function setStockMode(state: ItemFormState, mode: 'count' | 'estimate'): ItemFormState {
  return {
    ...state,
    stock_level: mode === 'estimate' ? (state.stock_level ?? 'medium') : null,
    autoStockMode: false,
  };
}

/** Umschalten Bauteil/Filament. Filament bekommt Einheit g und eine Filament-Kategorie. */
export function changeItemType(
  index: CategoryIndex,
  state: ItemFormState,
  item_type: ItemType,
): ItemFormState {
  if (item_type === state.item_type) return state;
  if (item_type === 'filament') {
    const own = index.find(state.category);
    const category = own?.item_type === 'filament' ? own.name : FILAMENT_CATEGORY;
    return { ...changeCategory(index, state, category, 'filament'), unit: 'g', stock_level: null };
  }
  const current = index.find(state.category);
  const keep = state.category !== FILAMENT_CATEGORY && current?.item_type !== 'filament';
  const next = changeCategory(index, state, keep ? state.category : '', 'part');
  return {
    ...next,
    // Ein Bauteil baut keinen Namen: den bisher angezeigten behalten.
    name: effectiveName(state),
    unit: next.unit === 'g' ? DEFAULT_UNITS[getLanguage()] : next.unit,
    autoSpoolWeight: null,
  };
}

/**
 * Name aus Material, Zusatz und Farbe (nur Filament, sonst `''`). Hat die Vorlage eines der Felder nicht,
 * zählt ein freies Attribut mit diesem Namen.
 */
export function generatedName(state: Pick<ItemFormState, 'item_type' | 'fields' | 'extras'>): string {
  if (state.item_type !== 'filament') return '';
  const values: Record<string, string> = {};
  for (const extra of state.extras) {
    const key = normalizeAttributeKey(extra.key);
    if (key) values[key] = extra.value;
  }
  return filamentName({ ...values, ...state.fields }, getLanguage());
}

/** Angezeigter und gespeicherter Name: bei Filament im Automatik-Modus der gebaute, sonst der getippte. */
export function effectiveName(state: ItemFormState): string {
  return state.item_type === 'filament' && state.autoName ? generatedName(state) : state.name;
}

/** Name von Hand geändert: ab jetzt eine Ausnahme, die nicht mehr Material, Zusatz und Farbe folgt. */
export function changeName(state: ItemFormState, name: string): ItemFormState {
  return { ...state, name, autoName: false };
}

/** Zurück zum gebauten Namen. */
export function resetAutoName(state: ItemFormState): ItemFormState {
  return { ...state, name: generatedName(state), autoName: true };
}

/**
 * Feldwert ändern. Beim Filament-Hersteller wird das Leergewicht aus der Spulenliste vorbelegt, wenn der
 * Hersteller genau eine bekannte Spule hat und das Leergewicht leer ist oder selbst vorbelegt war.
 */
export function changeField(state: ItemFormState, key: string, value: string): ItemFormState {
  const next = { ...state, fields: { ...state.fields, [key]: value } };
  if (state.item_type !== 'filament' || key !== 'hersteller') return next;
  const current = next.fields.leergewicht_g ?? '';
  if (current.trim() !== '' && current !== state.autoSpoolWeight) return next;
  const spools = spoolsFor(value);
  const suggestion = spools.length === 1 && spools[0] ? toInputString(spools[0].leergewicht_g) : '';
  return {
    ...next,
    fields: { ...next.fields, leergewicht_g: suggestion },
    autoSpoolWeight: suggestion === '' ? null : suggestion,
  };
}

/** Leergewicht aus der Spulenliste gewählt (Hersteller mit mehreren Spulenarten). */
export function pickSpoolWeight(state: ItemFormState, grams: number): ItemFormState {
  const value = toInputString(grams);
  return { ...state, fields: { ...state.fields, leergewicht_g: value }, autoSpoolWeight: value };
}

function parseFieldValue(field: FieldDef, raw: string): { value?: AttributeValue; error?: string } {
  const text = raw.trim();
  if (text === '') return {};
  switch (field.kind) {
    case 'number': {
      const n = parseNumber(text);
      return n === null ? { error: getT().itemForm.errors.number } : { value: n };
    }
    case 'color':
      return isValidHex(text) ? { value: text.toUpperCase() } : { error: getT().itemForm.errors.color };
    default:
      return { value: text };
  }
}

/** Attribute aus Vorlagenfeldern und freien Zeilen. Fehler nach Feld: `fields.<key>` bzw. `extras.<id>`. */
export function collectAttributes(
  index: CategoryIndex,
  state: ItemFormState,
): { attributes: Attributes; errors: FormErrors } {
  const template = templateFor(index, state);
  const attributes: Attributes = {};
  const errors: FormErrors = {};

  for (const field of template?.fields ?? []) {
    const { value, error } = parseFieldValue(field, state.fields[field.key] ?? '');
    if (error) errors[`fields.${field.key}`] = error;
    else if (value !== undefined) attributes[field.key] = value;
  }

  for (const extra of state.extras) {
    const hasValue = extra.value.trim() !== '';
    if (extra.key.trim() === '' && !hasValue) continue;
    const key = normalizeAttributeKey(extra.key);
    if (!key) {
      errors[`extras.${extra.id}`] = getT().itemForm.errors.attributeName;
      continue;
    }
    if (key in attributes) {
      errors[`extras.${extra.id}`] = getT().itemForm.errors.attributeExists(key);
      continue;
    }
    if (hasValue) attributes[key] = coerceAttributeValue(extra.value);
  }
  return { attributes, errors };
}

function parseAmount(raw: string, required: boolean): { value: number | null; error?: string } {
  if (raw.trim() === '') return required ? { value: 0 } : { value: null };
  const n = parseNumber(raw);
  if (n === null) return { value: null, error: getT().itemForm.errors.number };
  if (n < 0) return { value: null, error: getT().api.inventory.validation.not_negative };
  return { value: n };
}

/** Berechnet Filament die Menge aus den Gewichten? Dann wird `quantity` nicht mitgeschickt. */
export function quantityFromWeights(index: CategoryIndex, state: ItemFormState): boolean {
  if (state.item_type !== 'filament') return false;
  const { attributes } = collectAttributes(index, state);
  return (
    numberAttribute(attributes, 'leergewicht_g') !== undefined &&
    numberAttribute(attributes, 'bruttogewicht_g') !== undefined
  );
}

export interface FormResult {
  payload: ItemCreateInput & ItemPatch;
  errors: FormErrors;
}

/**
 * Formular → Request-Body für POST bzw. PATCH. `original` (beim Bearbeiten) sorgt dafür, dass eine
 * unveränderte Menge nicht mitgeschickt wird und so kein paralleles Adjust überschreibt.
 */
export function formToPayload(index: CategoryIndex, state: ItemFormState, original?: Item): FormResult {
  const errors: FormErrors = {};
  const name = effectiveName(state).trim();
  if (name === '') {
    errors.name =
      state.item_type === 'filament' && state.autoName
        ? getT().itemForm.errors.nameFromFilament
        : getT().api.inventory.validation.name_empty;
  }

  const estimated = state.item_type === 'part' && state.stock_level !== null;
  // Beim Schätzen sind Menge und Mindestbestand ausgeblendet: nicht prüfen, Menge nicht senden.
  const quantity = estimated ? { value: null } : parseAmount(state.quantity, true);
  if (quantity.error) errors.quantity = quantity.error;
  const minQuantity = parseAmount(state.min_quantity, false);
  if (minQuantity.error && !estimated) errors.min_quantity = minQuantity.error;

  const price = parseAmount(state.price, false);
  if (price.error) errors.price = price.error;
  else if (price.value !== null && price.value > PRICE_MAX)
    errors.price = getT().api.inventory.validation.price_too_high;

  const { attributes, errors: attributeErrors } = collectAttributes(index, state);
  Object.assign(errors, attributeErrors);

  const category = state.category.trim() || DEFAULT_CATEGORY;
  const unit = state.item_type === 'filament' ? 'g' : state.unit.trim() || unitFor(index, 'part', category);

  const payload: ItemCreateInput & ItemPatch = {
    item_type: state.item_type,
    name,
    category,
    location_id: state.location_id,
    min_quantity: minQuantity.error ? (original?.min_quantity ?? null) : minQuantity.value,
    stock_level: estimated ? state.stock_level : null,
    unit,
    price: price.value,
    notes: state.notes.trim() === '' ? null : state.notes.trim(),
    attributes,
  };

  const weightsKnown =
    state.item_type === 'filament' &&
    numberAttribute(attributes, 'leergewicht_g') !== undefined &&
    numberAttribute(attributes, 'bruttogewicht_g') !== undefined;
  const quantityChanged = !original || quantity.value !== original.quantity;
  if (!weightsKnown && quantityChanged && quantity.value !== null) payload.quantity = quantity.value;

  return { payload, errors };
}

export function hasErrors(errors: FormErrors): boolean {
  return Object.values(errors).some(Boolean);
}

/**
 * Auswahllisten für Textfelder: bereits benutzte Werte derselben Kategorie (bei Filament: aller Filamente),
 * beim Filament-Hersteller zusätzlich die Hersteller aus der Spulenliste. Alphabetisch, ohne Doppelte.
 */
export function fieldSuggestions(
  items: readonly Item[],
  template: CategoryTemplate | undefined,
  item_type: ItemType,
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const field of template?.fields ?? []) {
    if (field.kind !== 'text') continue;
    const values = new Map<string, string>();
    if (item_type === 'filament' && field.key === 'hersteller') {
      for (const brand of SPOOL_BRANDS) values.set(brand.toLowerCase(), brand);
    }
    for (const item of items) {
      if (item.item_type !== item_type) continue;
      if (item_type === 'part' && template && !sameCategory(item.category, template.name)) continue;
      const value = item.attributes[field.key];
      if (typeof value !== 'string' || value.trim() === '') continue;
      const key = value.trim().toLowerCase();
      if (!values.has(key)) values.set(key, value.trim());
    }
    if (values.size > 0) result[field.key] = [...values.values()].sort(compareText);
  }
  return result;
}
