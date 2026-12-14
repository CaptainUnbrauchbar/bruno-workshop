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
  type CategoryFormState,
} from '../../../../src/client/lib/inventory/categoryForm';
import type { Category } from '../../../../src/shared/inventory/schemas';
import { CATEGORIES } from '../../inventory/fixtures';

const schrauben: Category = {
  ...CATEGORIES.find((c) => c.name === 'Schrauben')!,
  id: 1,
  item_count: 3,
  created_at: '2026-12-11T10:00:00Z',
  updated_at: '2026-12-11T10:00:00Z',
};

describe('deriveFieldKey', () => {
  it('bildet Keys aus Bezeichnung und Einheit', () => {
    expect(deriveFieldKey('Länge', 'mm')).toBe('laenge_mm');
    expect(deriveFieldKey('Länge (mm)', 'mm')).toBe('laenge_mm');
    expect(deriveFieldKey('Haftkraft', 'kg')).toBe('haftkraft_kg');
    expect(deriveFieldKey('Spannung', 'V')).toBe('spannung_v');
    expect(deriveFieldKey('Temperatur', '°C')).toBe('temperatur');
    expect(deriveFieldKey('Gewinde')).toBe('gewinde');
    expect(deriveFieldKey('123')).toBeNull();
  });

  it('gespeicherte Felder behalten ihren Key, Einheit nur bei Zahlen', () => {
    expect(
      fieldKey(newFieldDraft({ fixedKey: 'laenge_mm', label: 'Gesamtlänge', unit: 'cm', kind: 'number' })),
    ).toBe('laenge_mm');
    expect(fieldKey(newFieldDraft({ label: 'Länge', unit: 'mm', kind: 'text' }))).toBe('laenge');
    expect(fieldKey(newFieldDraft({ label: 'Länge', unit: 'mm', kind: 'number' }))).toBe('laenge_mm');
  });
});

describe('categoryToForm / formToCategory', () => {
  it('ergibt unverändert gespeichert dieselbe Kategorie', () => {
    const { payload, errors } = formToCategory(categoryToForm(schrauben));
    expect(errors).toEqual({});
    expect(payload).toEqual({
      name: 'Schrauben',
      item_type: 'part',
      unit: 'Stk',
      estimate: true,
      fields: schrauben.fields,
      summary: schrauben.summary,
    });
  });

  it('behält die Reihenfolge der Karten-Chips und hängt neue hinten an', () => {
    let state = categoryToForm(schrauben);
    const norm = state.fields.find((f) => f.fixedKey === 'norm')!;
    const kopf = state.fields.find((f) => f.fixedKey === 'kopfform')!;
    state = toggleSummary(state, kopf.id); // entfernen
    state = toggleSummary(state, norm.id); // hinzufügen
    expect(formToCategory(state).payload.summary).toEqual(['gewinde', 'laenge_mm', 'material', 'norm']);
  });

  it('höchstens vier Felder auf der Karte', () => {
    const state = categoryToForm(schrauben);
    const norm = state.fields.find((f) => f.fixedKey === 'norm')!;
    expect(toggleSummary(state, norm.id)).toBe(state);
  });

  it('neues Feld: Key aus Bezeichnung, Auswahlwerte und Vorbelegung', () => {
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
    });
  });

  it('meldet fehlenden Namen, leere Bezeichnung, doppelte Keys und falsche Vorbelegung', () => {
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

  it('Filament: Einheit g, nie geschätzt, Gewichtsfelder sind fest eingebaut', () => {
    const leer = newFieldDraft({ label: 'Leergewicht', kind: 'number', unit: 'g' });
    const state = { ...emptyCategoryForm('filament', 'Proben'), unit: 'Stk', estimate: true, fields: [leer] };
    const { payload, errors } = formToCategory(state);
    expect(payload).toMatchObject({ unit: 'g', estimate: false });
    expect(errors[`field.${leer.id}.label`]).toContain('fest eingebaut');
  });
});

describe('Felder bearbeiten', () => {
  const state = categoryToForm(schrauben);
  const [first, second] = state.fields;

  it('verschiebt Felder und bleibt an den Rändern stehen', () => {
    const moved = moveField(state, first!.id, 1);
    expect(moved.fields.slice(0, 2).map((f) => f.fixedKey)).toEqual(['laenge_mm', 'gewinde']);
    expect(moveField(state, first!.id, -1)).toBe(state);
  });

  it('entfernt Felder samt Karten-Chip', () => {
    const removed = removeField(state, first!.id);
    expect(removed.fields).toHaveLength(state.fields.length - 1);
    expect(formToCategory(removed).payload.summary).toEqual(['laenge_mm', 'kopfform', 'material']);
  });

  it('ändert einzelne Angaben', () => {
    const changed = updateField(state, second!.id, { label: 'Gesamtlänge' });
    expect(formToCategory(changed).payload.fields[1]).toMatchObject({
      key: 'laenge_mm',
      label: 'Gesamtlänge',
    });
  });

  it('parseOptions: eine pro Zeile, ohne leere und doppelte', () => {
    expect(parseOptions(' M3 \n\nM4\nm3\n')).toEqual(['M3', 'M4']);
  });
});
