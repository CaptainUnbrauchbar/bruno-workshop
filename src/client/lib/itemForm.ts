// Zustand und Umwandlung des Teile-Formulars. Rein funktional, damit es ohne DOM testbar ist.

import {
  DEFAULT_CATEGORY,
  DEFAULT_UNIT,
  FILAMENT_CATEGORY,
  defaultUnit,
  templateForItem,
} from '../../shared/categories';
import { numberAttribute } from '../../shared/filament';
import { parseNumber, toInputString } from '../../shared/format';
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
} from '../../shared/schemas';
import { coerceAttributeValue, isValidHex, normalizeAttributeKey } from './attributes';

export interface ExtraAttribute {
  /** Stabile ID für React-Keys, unabhängig vom (editierbaren) Attribut-Key. */
  id: string;
  key: string;
  value: string;
}

export interface ItemFormState {
  item_type: ItemType;
  name: string;
  category: string;
  location_id: number | null;
  quantity: string;
  min_quantity: string;
  /** `null` = gezählt, sonst geschätzter Füllstand (nur Bauteile). */
  stock_level: StockLevel | null;
  /** Zählen/Schätzen folgt noch der Vorlage (bis man selbst umschaltet oder ein Teil bearbeitet). */
  autoStockMode: boolean;
  unit: string;
  notes: string;
  /** Werte der Vorlagenfelder (als Text, wie im Eingabefeld). */
  fields: Record<string, string>;
  /** Freie Attribute außerhalb der Vorlage. */
  extras: ExtraAttribute[];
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
  state: Pick<ItemFormState, 'item_type' | 'category'>,
): CategoryTemplate | undefined {
  return templateForItem(state.item_type, state.category);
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
  options: { item_type?: ItemType; category?: string; location_id?: number | null } = {},
) {
  const item_type = options.item_type ?? 'part';
  const category = options.category ?? (item_type === 'filament' ? FILAMENT_CATEGORY : '');
  const state: ItemFormState = {
    item_type,
    name: '',
    category,
    location_id: options.location_id ?? null,
    quantity: '',
    min_quantity: '',
    stock_level: defaultStockLevel(item_type, templateForItem(item_type, category)),
    autoStockMode: true,
    unit: defaultUnit(item_type, category),
    notes: '',
    fields: defaultFieldValues(templateForItem(item_type, category)),
    extras: [],
  };
  return state;
}

/** Formular aus einem bestehenden Teil (Bearbeiten oder Duplizieren). */
export function itemToForm(item: Item): ItemFormState {
  const template = templateForItem(item.item_type, item.category);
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
    category: item.category,
    location_id: item.location_id,
    quantity: toInputString(item.quantity),
    min_quantity: item.min_quantity === null ? '' : toInputString(item.min_quantity),
    stock_level: item.stock_level,
    autoStockMode: false,
    unit: item.unit,
    notes: item.notes ?? '',
    fields,
    extras,
  };
}

/**
 * Kategorie (und ggf. Typ) wechseln: Werte von Feldern, die die neue Vorlage nicht kennt, wandern zu den
 * freien Attributen statt zu verschwinden – außer unveränderte Standardwerte der alten Vorlage.
 * Neue Vorlagenfelder übernehmen passende freie Attribute.
 */
export function changeCategory(
  state: ItemFormState,
  category: string,
  item_type: ItemType = state.item_type,
): ItemFormState {
  const previousDefaults = defaultFieldValues(templateFor(state));
  const next = templateForItem(item_type, category);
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
  const oldDefault = defaultUnit(state.item_type, state.category);
  const unit = state.unit === oldDefault || state.unit === '' ? defaultUnit(item_type, category) : state.unit;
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

/** Umschalten Bauteil/Filament. Filament bekommt Einheit g und die Filament-Vorlage. */
export function changeItemType(state: ItemFormState, item_type: ItemType): ItemFormState {
  if (item_type === state.item_type) return state;
  if (item_type === 'filament') {
    return { ...changeCategory(state, FILAMENT_CATEGORY, 'filament'), unit: 'g', stock_level: null };
  }
  const category = state.category === FILAMENT_CATEGORY ? '' : state.category;
  const next = changeCategory(state, category, 'part');
  return { ...next, unit: next.unit === 'g' ? DEFAULT_UNIT : next.unit };
}

function parseFieldValue(field: FieldDef, raw: string): { value?: AttributeValue; error?: string } {
  const text = raw.trim();
  if (text === '') return {};
  switch (field.kind) {
    case 'number': {
      const n = parseNumber(text);
      return n === null ? { error: 'Bitte eine Zahl eingeben' } : { value: n };
    }
    case 'color':
      return isValidHex(text) ? { value: text.toUpperCase() } : { error: 'Farbwert wie #1A1A1A' };
    default:
      return { value: text };
  }
}

/** Attribute aus Vorlagenfeldern und freien Zeilen. Fehler nach Feld: `fields.<key>` bzw. `extras.<id>`. */
export function collectAttributes(state: ItemFormState): { attributes: Attributes; errors: FormErrors } {
  const template = templateFor(state);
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
      errors[`extras.${extra.id}`] = 'Bitte einen Namen angeben';
      continue;
    }
    if (key in attributes) {
      errors[`extras.${extra.id}`] = `„${key}“ gibt es schon`;
      continue;
    }
    if (hasValue) attributes[key] = coerceAttributeValue(extra.value);
  }
  return { attributes, errors };
}

function parseAmount(raw: string, required: boolean): { value: number | null; error?: string } {
  if (raw.trim() === '') return required ? { value: 0 } : { value: null };
  const n = parseNumber(raw);
  if (n === null) return { value: null, error: 'Bitte eine Zahl eingeben' };
  if (n < 0) return { value: null, error: 'Darf nicht negativ sein' };
  return { value: n };
}

/** Berechnet Filament die Menge aus den Gewichten? Dann wird `quantity` nicht mitgeschickt. */
export function quantityFromWeights(state: ItemFormState): boolean {
  if (state.item_type !== 'filament') return false;
  const { attributes } = collectAttributes(state);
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
export function formToPayload(state: ItemFormState, original?: Item): FormResult {
  const errors: FormErrors = {};
  const name = state.name.trim();
  if (name === '') errors.name = 'Name darf nicht leer sein';

  const estimated = state.item_type === 'part' && state.stock_level !== null;
  // Beim Schätzen sind Menge und Mindestbestand ausgeblendet: nicht prüfen, Menge nicht senden.
  const quantity = estimated ? { value: null } : parseAmount(state.quantity, true);
  if (quantity.error) errors.quantity = quantity.error;
  const minQuantity = parseAmount(state.min_quantity, false);
  if (minQuantity.error && !estimated) errors.min_quantity = minQuantity.error;

  const { attributes, errors: attributeErrors } = collectAttributes(state);
  Object.assign(errors, attributeErrors);

  const category = state.category.trim() || DEFAULT_CATEGORY;
  const unit = state.item_type === 'filament' ? 'g' : state.unit.trim() || defaultUnit('part', category);

  const payload: ItemCreateInput & ItemPatch = {
    item_type: state.item_type,
    name,
    category,
    location_id: state.location_id,
    min_quantity: minQuantity.error ? (original?.min_quantity ?? null) : minQuantity.value,
    stock_level: estimated ? state.stock_level : null,
    unit,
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
