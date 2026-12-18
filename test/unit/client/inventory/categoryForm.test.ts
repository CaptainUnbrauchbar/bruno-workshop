import { describe, expect, it } from 'vitest';
import './setup';
import {
  categoryToForm,
  deriveFieldKey,
  emptyCategoryForm,
  fieldKey,
  formToCategory,
  moveField,
  newFieldDraft,
  parseOptions,
  removeField,
  toggleSummary,
  updateField,
  withFilamentFields,
  type CategoryFormState,
} from '../../../../src/client/lib/inventory/categoryForm';
import type { Category } from '../../../../src/shared/inventory/schemas';
import { CATEGORIES } from '../../inventory/fixtures';

const schrauben: Category = {
  ...CATEGORIES.find((c) => c.name === 'Schrauben')!,
  id: 1,
  slicer_preset: null,
  item_count: 3,
  created_at: '2026-12-11T10:00:00Z',
  updated_at: '2026-12-11T10:00:00Z',
};

describe('deriveFieldKey', () => {
  it('builds keys from label and unit', () => {
    expect(deriveFieldKey('Länge', 'mm')).toBe('laenge_mm');
    expect(deriveFieldKey('Länge (mm)', 'mm')).toBe('laenge_mm');
    expect(deriveFieldKey('Haftkraft', 'kg')).toBe('haftkraft_kg');
    expect(deriveFieldKey('Spannung', 'V')).toBe('spannung_v');
    expect(deriveFieldKey('Temperatur', '°C')).toBe('temperatur');
    expect(deriveFieldKey('Gewinde')).toBe('gewinde');
    expect(deriveFieldKey('123')).toBeNull();
  });

  it('stored fields keep their key, unit only for numbers', () => {
    expect(
      fieldKey(newFieldDraft({ fixedKey: 'laenge_mm', label: 'Gesamtlänge', unit: 'cm', kind: 'number' })),
    ).toBe('laenge_mm');
    expect(fieldKey(newFieldDraft({ label: 'Länge', unit: 'mm', kind: 'text' }))).toBe('laenge');
    expect(fieldKey(newFieldDraft({ label: 'Länge', unit: 'mm', kind: 'number' }))).toBe('laenge_mm');
  });
});

describe('categoryToForm / formToCategory', () => {
  it('saved unchanged gives the same category', () => {
    const { payload, errors } = formToCategory(categoryToForm(schrauben));
    expect(errors).toEqual({});
    expect(payload).toEqual({
      name: 'Schrauben',
      item_type: 'part',
      unit: 'Stk',
      estimate: true,
      fields: schrauben.fields,
      summary: schrauben.summary,
      slicer_preset: null,
    });
  });

  it('keeps the order of the card chips and appends new ones at the end', () => {
    let state = categoryToForm(schrauben);
    const norm = state.fields.find((f) => f.fixedKey === 'norm')!;
    const kopf = state.fields.find((f) => f.fixedKey === 'kopfform')!;
    state = toggleSummary(state, kopf.id); // remove
    state = toggleSummary(state, norm.id); // add
    expect(formToCategory(state).payload.summary).toEqual(['gewinde', 'laenge_mm', 'material', 'norm']);
  });

  it('at most four fields on the card', () => {
    const state = categoryToForm(schrauben);
    const norm = state.fields.find((f) => f.fixedKey === 'norm')!;
    expect(toggleSummary(state, norm.id)).toBe(state);
  });

  it('new field: key from label, options and preset', () => {
    let state: CategoryFormState = { ...emptyCategoryForm('part', 'Kabel'), unit: 'm' };
    const querschnitt = newFieldDraft({
      label: 'Querschnitt',
      kind: 'number',
      unit: 'mm²',
      defaultValue: '1,5',
    });
    const farbe = newFieldDraft({ label: 'Farbe', kind: 'select', options: 'Rot\n\nschwarz\nRot \nSchwarz' });
    state = { ...state, fields: [querschnitt, farbe] };
    state = toggleSummary(state, farbe.id);
    const { payload, errors } = formToCategory(state);
    expect(errors).toEqual({});
    expect(payload).toEqual({
      name: 'Kabel',
      item_type: 'part',
      unit: 'm',
      estimate: false,
      fields: [
        { key: 'querschnitt', label: 'Querschnitt', kind: 'number', unit: 'mm²', default: 1.5 },
        { key: 'farbe', label: 'Farbe', kind: 'select', options: ['Rot', 'schwarz'] },
      ],
      summary: ['farbe'],
      slicer_preset: null,
    });
  });

  it('reports missing name, empty label, duplicate keys and wrong preset', () => {
    const a = newFieldDraft({ label: 'Länge', kind: 'number', unit: 'mm' });
    const b = newFieldDraft({ label: 'Länge (mm)', kind: 'text' });
    const c = newFieldDraft({ label: '  ' });
    const d = newFieldDraft({ label: 'Durchmesser', kind: 'number', defaultValue: 'dick' });
    const { errors } = formToCategory({ ...emptyCategoryForm(), fields: [a, b, c, d] });
    expect(errors).toEqual({
      name: 'Name darf nicht leer sein',
      [`field.${b.id}.label`]: 'Das Feld „laenge_mm“ gibt es schon',
      [`field.${c.id}.label`]: 'Bitte eine Bezeichnung angeben',
      [`field.${d.id}.default`]: 'Bitte eine Zahl eingeben',
    });
  });

  it('filament: unit g, never estimated, weight fields are built in', () => {
    const leer = newFieldDraft({ label: 'Leergewicht', kind: 'number', unit: 'g' });
    const state = { ...emptyCategoryForm('filament', 'Proben'), unit: 'Stk', estimate: true, fields: [leer] };
    const { payload, errors } = formToCategory(state);
    expect(payload).toMatchObject({ unit: 'g', estimate: false });
    expect(errors[`field.${leer.id}.label`]).toContain('fest eingebaut');
  });
});

describe('editing fields', () => {
  const state = categoryToForm(schrauben);
  const [first, second] = state.fields;

  it('moves fields and stops at the edges', () => {
    const moved = moveField(state, first!.id, 1);
    expect(moved.fields.slice(0, 2).map((f) => f.fixedKey)).toEqual(['laenge_mm', 'gewinde']);
    expect(moveField(state, first!.id, -1)).toBe(state);
  });

  it('removes fields together with their card chip', () => {
    const removed = removeField(state, first!.id);
    expect(removed.fields).toHaveLength(state.fields.length - 1);
    expect(formToCategory(removed).payload.summary).toEqual(['laenge_mm', 'kopfform', 'material']);
  });

  it('changes single entries', () => {
    const changed = updateField(state, second!.id, { label: 'Gesamtlänge' });
    expect(formToCategory(changed).payload.fields[1]).toMatchObject({
      key: 'laenge_mm',
      label: 'Gesamtlänge',
    });
  });

  it('parseOptions: one per line, without empty and duplicate ones', () => {
    expect(parseOptions(' M3 \n\nM4\nm3\n')).toEqual(['M3', 'M4']);
  });
});

describe('the OrcaSlicer preset of a filament category', () => {
  const filament: Category = {
    ...CATEGORIES.find((c) => c.name === 'Filament')!,
    id: 9,
    slicer_preset: null,
    item_count: 2,
    created_at: '2026-12-11T10:00:00Z',
    updated_at: '2026-12-11T10:00:00Z',
  };

  it('comes into the form and back, trimmed; empty is null', () => {
    const state = categoryToForm({ ...filament, slicer_preset: 'Sunlu PLA+ @BBL P2S' });
    expect(state.slicer_preset).toBe('Sunlu PLA+ @BBL P2S');
    expect(formToCategory({ ...state, slicer_preset: '  My PETG (dry) ' }).payload.slicer_preset).toBe(
      'My PETG (dry)',
    );
    expect(formToCategory({ ...state, slicer_preset: ' ' }).payload.slicer_preset).toBeNull();
  });

  it('is checked like on the server: one line, at most 120 characters', () => {
    const state = categoryToForm(filament);
    expect(formToCategory({ ...state, slicer_preset: 'x'.repeat(121) }).errors.slicer_preset).toMatch(/120/);
    expect(formToCategory({ ...state, slicer_preset: 'a\tb' }).errors.slicer_preset).toBeDefined();
    expect(formToCategory({ ...state, slicer_preset: 'x'.repeat(120) }).errors.slicer_preset).toBeUndefined();
  });

  it('parts and tools send none', () => {
    const state = { ...categoryToForm(schrauben), slicer_preset: 'left over' };
    expect(formToCategory(state).payload.slicer_preset).toBeNull();
  });

  it('a new filament category starts with the fields of “Filament”, keys included', () => {
    const fresh = withFilamentFields(emptyCategoryForm('filament', 'Sunlu PLA+'), filament);
    expect(fresh.fields.map((f) => fieldKey(f))).toEqual(filament.fields.map((f) => f.key));
    expect(formToCategory(fresh).payload.summary).toEqual(filament.summary);
    // Not for other kinds, and never over fields already there.
    expect(withFilamentFields(emptyCategoryForm('part'), filament).fields).toEqual([]);
    const own = { ...fresh, fields: [newFieldDraft({ label: 'Härte' })] };
    expect(withFilamentFields(own, filament)).toBe(own);
  });

  it('switched to another kind, the untouched copy goes again; changed fields stay', () => {
    const fresh = withFilamentFields(emptyCategoryForm('filament', 'Sunlu PLA+'), filament);
    // part → filament → part: a part category without the fields of a spool.
    const part = withFilamentFields({ ...fresh, item_type: 'part' }, filament);
    expect([part.fields, part.summary]).toEqual([[], []]);
    expect(formToCategory(part).payload.fields).toEqual([]);
    // … and back to filament: the copy again.
    const again = withFilamentFields({ ...part, item_type: 'filament' }, filament);
    expect(again.fields.map((f) => fieldKey(f))).toEqual(filament.fields.map((f) => f.key));

    const [first, ...rest] = fresh.fields;
    const changed = {
      ...fresh,
      item_type: 'tool' as const,
      fields: [{ ...first!, label: 'Werkstoff' }, ...rest],
    };
    expect(withFilamentFields(changed, filament)).toBe(changed);
    const fewerChips = { ...fresh, item_type: 'part' as const, summary: fresh.summary.slice(1) };
    expect(withFilamentFields(fewerChips, filament)).toBe(fewerChips);
  });
});
