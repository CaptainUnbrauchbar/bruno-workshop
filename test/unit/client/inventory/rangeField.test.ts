// The `range` field kind in the client: the item form (two inputs, one stored text), the display and the category form.
import { describe, expect, it } from 'vitest';
import './setup';
import { formatAttributeValue, summaryChips } from '../../../../src/client/lib/inventory/attributes';
import {
  formToCategory,
  newFieldDraft,
  emptyCategoryForm,
} from '../../../../src/client/lib/inventory/categoryForm';
import {
  changeField,
  collectAttributes,
  emptyForm,
  formToPayload,
  hasErrors,
  itemToForm,
} from '../../../../src/client/lib/inventory/itemForm';
import { categoryIndex as index, makeItem } from '../../inventory/fixtures';

const filament = () => ({ ...emptyForm(index, { item_type: 'filament' }), name: 'PETG Schwarz' });

describe('range fields in the item form', () => {
  it('stores two values as the canonical text', () => {
    let state = filament();
    state = changeField(state, 'temp_duese', '230–250');
    state = changeField(state, 'temp_bett', '70-80');
    const { attributes, errors } = collectAttributes(index, state);
    expect(errors).toEqual({});
    expect(attributes).toMatchObject({ temp_duese: '230–250', temp_bett: '70–80' });
  });

  it('an empty “to” stores a single value', () => {
    const state = changeField(filament(), 'temp_duese', '240');
    expect(collectAttributes(index, state).attributes.temp_duese).toBe('240');
  });

  it('leaves the field out when both inputs are empty', () => {
    const state = changeField(filament(), 'temp_duese', '');
    expect(collectAttributes(index, state).attributes).not.toHaveProperty('temp_duese');
  });

  it('reports text that is no range, with the message of the field', () => {
    const state = changeField(filament(), 'temp_duese', 'heiß');
    const { errors } = collectAttributes(index, state);
    expect(hasErrors(errors)).toBe(true);
    expect(errors['fields.temp_duese']).toBeTruthy();
    expect(hasErrors(formToPayload(index, state).errors)).toBe(true);
  });

  it('is pre-filled from the stored value when editing', () => {
    const item = makeItem({
      id: 1,
      item_type: 'filament',
      category: 'Filament',
      name: 'PETG Schwarz',
      attributes: { material: 'PETG', temp_duese: '230–250', temp_bett: '80' },
    });
    const state = itemToForm(index, item);
    expect(state.fields.temp_duese).toBe('230–250');
    expect(state.fields.temp_bett).toBe('80');
    expect(formToPayload(index, state, item).payload.attributes).toMatchObject({
      temp_duese: '230–250',
      temp_bett: '80',
    });
  });
});

describe('range values on display', () => {
  const field = { key: 'temp_duese', label: 'Düsentemperatur', kind: 'range' as const, unit: '°C' };

  it('shows the range with its unit', () => {
    expect(formatAttributeValue('temp_duese', '230–250', field)).toBe('230–250 °C');
    expect(formatAttributeValue('temp_duese', '240', field)).toBe('240 °C');
  });

  it('formats decimals in the language of the app', () => {
    expect(formatAttributeValue('temp_bett', '52.5–60', { ...field, key: 'temp_bett' })).toMatch(
      /^52[.,]5–60 °C$/,
    );
  });

  it('still shows an old numeric value (before the migration) with its unit', () => {
    expect(formatAttributeValue('temp_duese', 240, field)).toBe('240 °C');
  });

  it('chips on the card use it', () => {
    const item = makeItem({
      id: 1,
      name: 'PETG Schwarz',
      item_type: 'filament',
      category: 'Filament',
      attributes: { material: 'PETG', temp_duese: '230–250' },
    });
    const chips = summaryChips(
      {
        ...index,
        find: (name) => index.find(name) && { ...index.find(name)!, summary: ['material', 'temp_duese'] },
      },
      item,
    );
    expect(chips).toContain('230–250 °C');
  });
});

describe('range fields in the category form', () => {
  it('a range field keeps its unit and a default is written canonically', () => {
    const state = emptyCategoryForm('part', 'Test');
    state.fields = [
      newFieldDraft({ label: 'Temperatur', kind: 'range', unit: '°C', defaultValue: '250 - 230' }),
    ];
    const { payload, errors } = formToCategory(state);
    expect(errors).toEqual({});
    expect(payload.fields).toEqual([
      { key: 'temperatur', label: 'Temperatur', kind: 'range', unit: '°C', default: '230–250' },
    ]);
  });

  it('refuses a default that is no range', () => {
    const state = emptyCategoryForm('part', 'Test');
    state.fields = [newFieldDraft({ label: 'Temperatur', kind: 'range', defaultValue: 'warm' })];
    expect(hasErrors(formToCategory(state).errors)).toBe(true);
  });
});
