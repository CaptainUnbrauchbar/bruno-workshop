// State and conversion of the category form. Purely functional so that it is testable without a DOM.

import { DEFAULT_UNITS, MAX_SUMMARY_KEYS, categoryIssues } from '../../../shared/inventory/categories';
import { SLICER_PRESET_MAX_LENGTH } from '../../../shared/inventory/limits';
import { formatRange, parseRange } from '../../../shared/inventory/range';
import { parseNumber } from '../../../shared/inventory/format';
import type {
  AttributeValue,
  Category,
  CategoryCreateInput,
  FieldDef,
  FieldKind,
  ItemType,
} from '../../../shared/inventory/schemas';
import { getLanguage, getT } from '../../i18n';
import { isValidHex, normalizeAttributeKey } from './attributes';
import { toInputString } from '../format';
import type { FormErrors } from './itemForm';

export interface FieldDraft {
  /** Stable ID for React keys and errors, independent of the attribute key. */
  id: string;
  /** Key of a saved field – stays fixed so that existing values stay assigned. */
  fixedKey: string | null;
  label: string;
  kind: FieldKind;
  unit: string;
  /** Choice values, one per line. */
  options: string;
  defaultValue: string;
}

export interface CategoryFormState {
  name: string;
  item_type: ItemType;
  unit: string;
  estimate: boolean;
  fields: FieldDraft[];
  /** IDs of the fields that appear as a chip on the card, in this order. */
  summary: string[];
  /** Filament: name of the OrcaSlicer filament preset for the spools of this category (empty = none). */
  slicer_preset: string;
}

export const FIELD_UNIT_SUGGESTIONS = ['mm', 'cm', 'm', 'g', 'kg', '°C', 'V', 'A', 'W'] as const;

let draftCounter = 0;
export function newFieldDraft(overrides: Partial<FieldDraft> = {}): FieldDraft {
  draftCounter += 1;
  return {
    id: `field-${draftCounter}`,
    fixedKey: null,
    label: '',
    kind: 'text',
    unit: '',
    options: '',
    defaultValue: '',
    ...overrides,
  };
}

export function emptyCategoryForm(item_type: ItemType = 'part', name = ''): CategoryFormState {
  return {
    name,
    item_type,
    unit: item_type === 'filament' ? 'g' : DEFAULT_UNITS[getLanguage()],
    estimate: false,
    fields: [],
    summary: [],
    slicer_preset: '',
  };
}

/**
 * The fields a new filament category starts with: those of the built-in category “Filament” (material, maker,
 * colour …) with their keys, so that its spools get a name, a default filament ID and the same chips. Called on
 * every change of the kind: switched to another kind, the copy goes again as long as nobody changed it, so a part
 * category is never saved with the fields of a spool; fields the person made or changed stay.
 */
export function withFilamentFields(
  state: CategoryFormState,
  filament: Category | undefined,
): CategoryFormState {
  if (!filament) return state;
  if (state.item_type !== 'filament') {
    return isFilamentCopy(state, filament) ? { ...state, fields: [], summary: [] } : state;
  }
  if (state.fields.length > 0) return state;
  const copy = categoryToForm(filament);
  return { ...state, fields: copy.fields, summary: copy.summary };
}

/** Whether the fields and chips of `state` are still the copy of the built-in “Filament” (draft IDs aside). */
function isFilamentCopy(state: CategoryFormState, filament: Category): boolean {
  if (state.fields.length === 0) return false;
  const copy = categoryToForm(filament);
  const shape = (s: Pick<CategoryFormState, 'fields' | 'summary'>) =>
    JSON.stringify({
      fields: s.fields.map(({ id: _id, ...field }) => field),
      summary: s.summary.map((id) => s.fields.findIndex((field) => field.id === id)),
    });
  return shape(state) === shape(copy);
}

function valueToInput(value: AttributeValue | undefined): string {
  if (value === undefined) return '';
  if (typeof value === 'number') return toInputString(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return value;
}

export function categoryToForm(category: Category): CategoryFormState {
  const fields = category.fields.map((f) =>
    newFieldDraft({
      fixedKey: f.key,
      label: f.label,
      kind: f.kind,
      unit: f.unit ?? '',
      options: (f.options ?? []).join('\n'),
      defaultValue: valueToInput(f.default),
    }),
  );
  const idByKey = new Map(fields.map((d) => [d.fixedKey, d.id]));
  return {
    name: category.name,
    item_type: category.item_type,
    unit: category.unit,
    estimate: category.estimate,
    fields,
    summary: category.summary.flatMap((key) => idByKey.get(key) ?? []),
    slicer_preset: category.slicer_preset ?? '',
  };
}

// Units that work as a key suffix (as in `attributeUnit` when reading).
const KEY_SUFFIXES = new Set(['mm', 'cm', 'm', 'g', 'kg', 'ml', 'l', 'v', 'a', 'w', 'nm']);

/** Key from label and unit: “Länge” + mm → `laenge_mm`, “Gewinde” → `gewinde`. */
export function deriveFieldKey(label: string, unit = ''): string | null {
  const base = normalizeAttributeKey(label);
  if (!base) return null;
  const suffix = unit.trim().toLowerCase();
  if (!KEY_SUFFIXES.has(suffix) || base.endsWith(`_${suffix}`)) return base;
  return `${base}_${suffix}`.slice(0, 64);
}

/** Key under which the field is stored (fixed or derived). */
export function fieldKey(draft: FieldDraft): string | null {
  return (
    draft.fixedKey ??
    deriveFieldKey(draft.label, draft.kind === 'number' || draft.kind === 'range' ? draft.unit : '')
  );
}

export function updateField(
  state: CategoryFormState,
  id: string,
  changes: Partial<Omit<FieldDraft, 'id' | 'fixedKey'>>,
): CategoryFormState {
  return { ...state, fields: state.fields.map((f) => (f.id === id ? { ...f, ...changes } : f)) };
}

export function moveField(state: CategoryFormState, id: string, direction: -1 | 1): CategoryFormState {
  const from = state.fields.findIndex((f) => f.id === id);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= state.fields.length) return state;
  const fields = [...state.fields];
  const [moved] = fields.splice(from, 1);
  if (moved) fields.splice(to, 0, moved);
  return { ...state, fields };
}

export function removeField(state: CategoryFormState, id: string): CategoryFormState {
  return {
    ...state,
    fields: state.fields.filter((f) => f.id !== id),
    summary: state.summary.filter((s) => s !== id),
  };
}

/** Show a field on the card or not. No more than four. */
export function toggleSummary(state: CategoryFormState, id: string): CategoryFormState {
  if (state.summary.includes(id)) return { ...state, summary: state.summary.filter((s) => s !== id) };
  if (state.summary.length >= MAX_SUMMARY_KEYS) return state;
  return { ...state, summary: [...state.summary, id] };
}

/** Choice values: one per line, without empty and duplicate ones. */
export function parseOptions(text: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const line of text.split('\n')) {
    const value = line.trim();
    if (value === '' || seen.has(value.toLowerCase())) continue;
    seen.add(value.toLowerCase());
    result.push(value);
  }
  return result;
}

function parseDefault(draft: FieldDraft): { value?: AttributeValue; error?: string } {
  const text = draft.defaultValue.trim();
  if (text === '') return {};
  if (draft.kind === 'number') {
    const n = parseNumber(text);
    return n === null ? { error: getT().itemForm.errors.number } : { value: n };
  }
  if (draft.kind === 'range') {
    const range = parseRange(text, draft.unit.trim() || undefined);
    return range ? { value: formatRange(range) } : { error: getT().itemForm.errors.range };
  }
  if (draft.kind === 'color') {
    return isValidHex(text) ? { value: text.toUpperCase() } : { error: getT().itemForm.errors.color };
  }
  return { value: text };
}

/**
 * Form → request body. Errors by field: `name`, `field.<id>.label`, `field.<id>.default`,
 * `field.<id>.options`, `summary`, `slicer_preset`.
 */
export function formToCategory(state: CategoryFormState): {
  payload: CategoryCreateInput & { fields: FieldDef[]; summary: string[] };
  errors: FormErrors;
} {
  const t = getT();
  const errors: FormErrors = {};
  const name = state.name.trim();
  if (name === '') errors.name = t.api.inventory.validation.name_empty;

  const fields: FieldDef[] = [];
  const draftIds: string[] = [];
  const keyById = new Map<string, string>();
  for (const draft of state.fields) {
    const label = draft.label.trim();
    const key = fieldKey(draft);
    if (label === '') {
      errors[`field.${draft.id}.label`] = t.categoryForm.errors.labelRequired;
      continue;
    }
    if (!key) {
      errors[`field.${draft.id}.label`] = t.categoryForm.errors.labelLetter;
      continue;
    }
    const def: FieldDef = { key, label, kind: draft.kind };
    const unit = draft.unit.trim();
    if ((draft.kind === 'number' || draft.kind === 'range') && unit !== '') def.unit = unit;
    if (draft.kind === 'select') {
      const options = parseOptions(draft.options);
      if (options.length > 0) def.options = options;
    }
    const parsed = parseDefault(draft);
    if (parsed.error) errors[`field.${draft.id}.default`] = parsed.error;
    else if (parsed.value !== undefined) def.default = parsed.value;
    fields.push(def);
    draftIds.push(draft.id);
    keyById.set(draft.id, key);
  }

  const summary = state.summary.flatMap((id) => keyById.get(id) ?? []);
  for (const issue of categoryIssues(state.item_type, fields, summary)) {
    const [head, index, part] = issue.path.split('.');
    const id = head === 'fields' ? draftIds[Number(index)] : undefined;
    const message = t.api.inventory.categoryIssue(issue);
    if (id) errors[`field.${id}.${part === 'default' ? 'default' : 'label'}`] ??= message;
    else errors.summary ??= message;
  }

  const filament = state.item_type === 'filament';
  // Taken as typed (trimmed): the plug-in looks the preset up by its exact name.
  const slicerPreset = filament ? state.slicer_preset.trim() : '';
  if (slicerPreset.length > SLICER_PRESET_MAX_LENGTH) {
    errors.slicer_preset = t.api.inventory.validation.slicer_preset_too_long;
  } else if (/\p{Cc}/u.test(slicerPreset)) {
    errors.slicer_preset = t.api.inventory.validation.slicer_preset_line;
  }
  return {
    payload: {
      name,
      item_type: state.item_type,
      unit: filament ? 'g' : state.unit.trim() || DEFAULT_UNITS[getLanguage()],
      estimate: state.item_type === 'part' && state.estimate,
      fields,
      summary,
      slicer_preset: slicerPreset === '' ? null : slicerPreset,
    },
    errors,
  };
}
