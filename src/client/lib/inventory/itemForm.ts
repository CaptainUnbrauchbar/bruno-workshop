// State and conversion of the item form. Purely functional so that it is testable without a DOM.

import {
  DEFAULT_UNITS,
  FILAMENT_CATEGORY,
  defaultCategory,
  defaultUnit,
  sameCategory,
  templateForItem,
  type CategoryIndex,
} from '../../../shared/inventory/categories';
import { filamentName, numberAttribute } from '../../../shared/inventory/filament';
import { parseNumber } from '../../../shared/inventory/format';
import { formatRange, parseRangeInput } from '../../../shared/inventory/range';
import { PRICE_MAX } from '../../../shared/inventory/price';
import {
  FILAMENT_SPOOL_KEYS,
  UNIQUE_SPOOL_KEYS,
  changedKeptAttributes,
  normalizeSpoolFields,
} from '../../../shared/inventory/spoolFields';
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
  /** Stable ID for React keys, independent of the (editable) attribute key. */
  id: string;
  key: string;
  value: string;
}

export interface ItemFormState {
  item_type: ItemType;
  /** Typed name. For filament with `autoName` the built one (`effectiveName`) applies instead. */
  name: string;
  /** Filament: the name follows material, addition and colour until you change it yourself. */
  autoName: boolean;
  category: string;
  location_id: number | null;
  quantity: string;
  min_quantity: string;
  /** `null` = counted, otherwise estimated fill level (parts only). */
  stock_level: StockLevel | null;
  /** Counting/estimating still follows the template (until you switch it yourself or edit an item). */
  autoStockMode: boolean;
  unit: string;
  /** Purchase price in euros as input text: part per unit, filament per spool. Empty = unknown. */
  price: string;
  notes: string;
  /** Values of the template fields (as text, as in the input field). */
  fields: Record<string, string>;
  /** Free attributes outside the template. */
  extras: ExtraAttribute[];
  /** Empty weight that was pre-filled from the spool list (`null` = none or changed by hand). */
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

/** Default unit for kind and category (filament g, otherwise that of the category or that of the language). */
function unitFor(index: CategoryIndex, item_type: ItemType, category: string): string {
  return defaultUnit(item_type, templateForItem(index, item_type, category), getLanguage());
}

/** Template fields with default values (e.g. diameter 1.75 and nominal weight 1000 for filament). */
function defaultFieldValues(template: CategoryTemplate | undefined): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const field of template?.fields ?? []) {
    if (field.default !== undefined) fields[field.key] = valueToInput(field.default);
  }
  return fields;
}

/** Default stock kind of a template: small parts (estimate) are estimated, the rest counted. */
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
    quantity: item_type === 'tool' ? '1' : '',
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

/** Form from an existing item (editing or duplicating). */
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
    // If the name matches the rule it keeps following it (e.g. when duplicating with another colour).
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
 * Form for a copy of an item (`/item/new?duplicate=:id`). An NFC tag and a Bambu spool belong to one spool each,
 * so the copy starts without them (the server would refuse them with 409); the filament ID is a profile and stays.
 */
export function duplicateToForm(index: CategoryIndex, item: Item): ItemFormState {
  const attributes = { ...item.attributes };
  for (const key of UNIQUE_SPOOL_KEYS) delete attributes[key];
  return itemToForm(index, { ...item, attributes });
}

/**
 * Change category (and possibly type): values of fields the new template does not know move to the
 * free attributes instead of disappearing – except unchanged default values of the old template.
 * New template fields adopt matching free attributes.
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

  // Only adjust the unit if it was still the default of the old category.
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

/** The user switches counting/estimating – after that the mode no longer follows the template. */
export function setStockMode(state: ItemFormState, mode: 'count' | 'estimate'): ItemFormState {
  return {
    ...state,
    stock_level: mode === 'estimate' ? (state.stock_level ?? 'medium') : null,
    autoStockMode: false,
  };
}

/** Switch part/filament/tool. Filament gets the unit g and a filament category; tools default to count 1. */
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
  const keep =
    state.category !== '' &&
    state.category !== FILAMENT_CATEGORY &&
    (current ? current.item_type === item_type : state.item_type === item_type);
  const next = changeCategory(index, state, keep ? state.category : '', item_type);
  const quantity =
    item_type === 'tool' && (next.quantity.trim() === '' || next.quantity.trim() === '0')
      ? '1'
      : next.quantity;
  return {
    ...next,
    // Parts and tools do not build a name: keep the one shown so far.
    name: effectiveName(state),
    quantity,
    stock_level: item_type === 'part' ? next.stock_level : null,
    unit: next.unit === 'g' ? DEFAULT_UNITS[getLanguage()] : next.unit,
    autoSpoolWeight: null,
  };
}

/**
 * Name from material, addition and colour (filament only, otherwise `''`). If the template lacks one of the fields,
 * a free attribute with that name counts.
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

/** Displayed and saved name: for filament in automatic mode the built one, otherwise the typed one. */
export function effectiveName(state: ItemFormState): string {
  return state.item_type === 'filament' && state.autoName ? generatedName(state) : state.name;
}

/** Name changed by hand: from now on an exception that no longer follows material, addition and colour. */
export function changeName(state: ItemFormState, name: string): ItemFormState {
  return { ...state, name, autoName: false };
}

/** Back to the built name. */
export function resetAutoName(state: ItemFormState): ItemFormState {
  return { ...state, name: generatedName(state), autoName: true };
}

/**
 * Change a field value. For the filament manufacturer the empty weight is pre-filled from the spool list if the
 * manufacturer has exactly one known spool and the empty weight is empty or was pre-filled itself.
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

/** Empty weight chosen from the spool list (manufacturer with several spool types). */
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
    case 'range': {
      const range = parseRangeInput(text, field.unit);
      return range ? { value: formatRange(range) } : { error: getT().itemForm.errors.range };
    }
    case 'color':
      return isValidHex(text) ? { value: text.toUpperCase() } : { error: getT().itemForm.errors.color };
    default:
      return { value: text };
  }
}

/**
 * Attributes from template fields and free rows. Errors by field: `fields.<key>` or `extras.<id>`. Spool fields come
 * back in their stored form (as the server writes them) and only for filament.
 */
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
    // The NFC tag and the Bambu ID of a spool are linked at the touch panel only, never typed here.
    const linkedOnly =
      state.item_type === 'filament' && (UNIQUE_SPOOL_KEYS as readonly string[]).includes(key);
    if (key in attributes || linkedOnly) {
      errors[`extras.${extra.id}`] = getT().itemForm.errors.attributeExists(key);
      continue;
    }
    // A spool field typed as a free attribute stays text (a UID of digits only is no number).
    if (hasValue) {
      attributes[key] = FILAMENT_SPOOL_KEYS.includes(key)
        ? extra.value.trim()
        : coerceAttributeValue(extra.value);
    }
  }

  const spool = normalizeSpoolFields(state.item_type, attributes);
  for (const issue of spool.issues) {
    const message =
      issue.code === 'filament_only'
        ? getT().api.inventory.spoolFieldFilamentOnly(issue.key)
        : getT().api.inventory.spoolFieldInvalid(issue.key);
    const extra = state.extras.find((e) => normalizeAttributeKey(e.key) === issue.key);
    errors[extra ? `extras.${extra.id}` : `fields.${issue.key}`] = message;
  }
  return { attributes: spool.attributes, errors };
}

function parseAmount(raw: string, required: boolean): { value: number | null; error?: string } {
  if (raw.trim() === '') return required ? { value: 0 } : { value: null };
  const n = parseNumber(raw);
  if (n === null) return { value: null, error: getT().itemForm.errors.number };
  if (n < 0) return { value: null, error: getT().api.inventory.validation.not_negative };
  return { value: n };
}

/** Does filament compute the quantity from the weights? Then `quantity` is not sent. */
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
 * Form → request body for POST or PATCH. `original` (when editing) makes sure an
 * unchanged quantity is not sent and so does not overwrite a parallel adjust.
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
  // When estimating, quantity and minimum stock are hidden: do not validate, do not send the quantity.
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

  const category = state.category.trim() || defaultCategory(state.item_type);
  const unit =
    state.item_type === 'filament' ? 'g' : state.unit.trim() || unitFor(index, state.item_type, category);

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

/**
 * Form → PATCH body when editing `original`. Others write some attributes while this form may be open: the bridge
 * links tags and Bambu spools (the spool fields), and a booking or a weighing changes a filament's gross weight. So
 * those are sent only when the person changed them here (a cleared one as `null`); left out, the server keeps what
 * it has, and an old gross weight cannot put the quantity back.
 */
export function formToPatch(
  index: CategoryIndex,
  state: ItemFormState,
  original: Item,
): { patch: ItemPatch; errors: FormErrors } {
  const { payload, errors } = formToPayload(index, state, original);
  const { attributes, ...fields } = payload;
  return {
    patch: {
      ...fields,
      attributes: changedKeptAttributes(original.attributes, attributes ?? {}, state.item_type),
    },
    errors,
  };
}

export function hasErrors(errors: FormErrors): boolean {
  return Object.values(errors).some(Boolean);
}

/**
 * Choice lists for text fields: values already used in the same category (for filament: of all filaments),
 * for the filament manufacturer also the manufacturers from the spool list. Alphabetical, without duplicates.
 */
export function fieldSuggestions(
  items: readonly Item[],
  template: CategoryTemplate | undefined,
  item_type: ItemType,
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const field of template?.fields ?? []) {
    // Spool IDs belong to one spool each: other spools' values are no suggestions.
    if (field.kind !== 'text' || FILAMENT_SPOOL_KEYS.includes(field.key)) continue;
    const values = new Map<string, string>();
    if (item_type === 'filament' && field.key === 'hersteller') {
      for (const brand of SPOOL_BRANDS) values.set(brand.toLowerCase(), brand);
    }
    for (const item of items) {
      if (item.item_type !== item_type) continue;
      if (
        (item_type === 'part' || (item_type === 'tool' && field.key !== 'hersteller')) &&
        template &&
        !sameCategory(item.category, template.name)
      )
        continue;
      const value = item.attributes[field.key];
      if (typeof value !== 'string' || value.trim() === '') continue;
      const key = value.trim().toLowerCase();
      if (!values.has(key)) values.set(key, value.trim());
    }
    if (values.size > 0) result[field.key] = [...values.values()].sort(compareText);
  }
  return result;
}
