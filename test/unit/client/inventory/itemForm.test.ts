import { describe, expect, it } from 'vitest';
import './setup';
import {
  changeCategory,
  changeField,
  changeItemType,
  changeName,
  duplicateToForm,
  effectiveName,
  emptyForm,
  fieldSuggestions,
  formToPatch,
  formToPayload,
  generatedName,
  hasErrors,
  itemToForm,
  newExtra,
  pickSpoolWeight,
  quantityFromWeights,
  resetAutoName,
  setStockMode,
  templateFor,
  type ItemFormState,
} from '../../../../src/client/lib/inventory/itemForm';
import { categoryIndex as index, makeItem } from '../../inventory/fixtures';

const form = (overrides: Partial<ItemFormState> = {}): ItemFormState => ({
  ...emptyForm(index),
  name: 'Testteil',
  ...overrides,
});

describe('emptyForm', () => {
  it('component: counted, unit Stk, no fields', () => {
    const state = emptyForm(index);
    expect(state).toMatchObject({
      item_type: 'part',
      category: '',
      unit: 'Stk',
      stock_level: null,
      autoStockMode: true,
    });
    expect(state.fields).toEqual({});
  });

  it('filament: category Filament, unit g, defaults as input text', () => {
    const state = emptyForm(index, { item_type: 'filament' });
    expect(state).toMatchObject({ category: 'Filament', unit: 'g', stock_level: null });
    expect(state.fields).toEqual({ durchmesser_mm: '1,75', nenngewicht_g: '1000' });
  });

  it('small-part categories start estimated with "medium"', () => {
    expect(emptyForm(index, { category: 'Schrauben' }).stock_level).toBe('medium');
    expect(emptyForm(index, { category: 'Lager' }).stock_level).toBeNull();
  });

  it('tool: counted, quantity 1, unit Stk, never estimated', () => {
    const state = emptyForm(index, { item_type: 'tool' });
    expect(state).toMatchObject({
      item_type: 'tool',
      category: '',
      quantity: '1',
      unit: 'Stk',
      stock_level: null,
    });
  });
});

describe('changeCategory', () => {
  it('unknown fields move to the free attributes and back', () => {
    let state = changeCategory(index, form(), 'Schrauben');
    state = { ...state, fields: { ...state.fields, gewinde: 'M3', kopfform: 'Senkkopf', norm: '' } };

    state = changeCategory(index, state, 'Muttern');
    expect(state.fields.gewinde).toBe('M3');
    expect(state.fields.kopfform).toBeUndefined();
    // Empty fields are lost, filled ones are kept as free attributes.
    expect(state.extras.map((e) => [e.key, e.value])).toEqual([['kopfform', 'Senkkopf']]);

    state = changeCategory(index, state, 'Schrauben');
    expect(state.fields.kopfform).toBe('Senkkopf');
    expect(state.extras).toEqual([]);
  });

  it('moves free attributes with a matching name into template fields', () => {
    const state = changeCategory(index, form({ extras: [newExtra('Länge (mm)', '12')] }), 'Schrauben');
    expect(state.fields.laenge_mm).toBe('12');
    expect(state.extras).toEqual([]);
  });

  it('the unit follows the category only while it is the default', () => {
    expect(changeCategory(index, form({ unit: 'Stk' }), 'Schrauben').unit).toBe('Stk');
    expect(changeCategory(index, form({ unit: 'Pack' }), 'Schrauben').unit).toBe('Pack');
    expect(changeCategory(index, form({ unit: '' }), 'Lager').unit).toBe('Stk');
  });

  it('counting/estimating follows the template until the user switches it', () => {
    let state = changeCategory(index, form(), 'Schrauben');
    expect(state.stock_level).toBe('medium');
    state = changeCategory(index, { ...state, stock_level: 'high' }, 'Muttern');
    expect(state.stock_level).toBe('high');
    state = changeCategory(index, state, 'Lager');
    expect(state.stock_level).toBeNull();

    const manual = setStockMode(form(), 'count');
    expect(changeCategory(index, manual, 'Schrauben').stock_level).toBeNull();
  });
});

describe('setStockMode', () => {
  it('estimating keeps a chosen level, counting resets it', () => {
    expect(setStockMode(form(), 'estimate')).toMatchObject({ stock_level: 'medium', autoStockMode: false });
    expect(setStockMode(form({ stock_level: 'low' }), 'estimate').stock_level).toBe('low');
    expect(setStockMode(form({ stock_level: 'low' }), 'count').stock_level).toBeNull();
  });
});

describe('changeItemType', () => {
  it('to filament: template, unit g, never estimated', () => {
    const state = changeItemType(index, changeCategory(index, form(), 'Schrauben'), 'filament');
    expect(state).toMatchObject({
      item_type: 'filament',
      category: 'Filament',
      unit: 'g',
      stock_level: null,
    });
    expect(state.fields.nenngewicht_g).toBe('1000');
  });

  it('back to component: category empty, unit Stk', () => {
    const state = changeItemType(index, emptyForm(index, { item_type: 'filament' }), 'part');
    expect(state).toMatchObject({ item_type: 'part', category: '', unit: 'Stk' });
  });

  it('filament chosen by accident: unchanged defaults do not stick', () => {
    const filament = emptyForm(index, { item_type: 'filament' });
    expect(changeItemType(index, filament, 'part').extras).toEqual([]);

    const edited = { ...filament, fields: { ...filament.fields, durchmesser_mm: '2,85', material: 'PETG' } };
    const extras = changeItemType(index, edited, 'part').extras.map((e) => [e.key, e.value]);
    expect(extras).toEqual([
      ['durchmesser_mm', '2,85'],
      ['material', 'PETG'],
    ]);
  });

  it('to tool: clears estimate, defaults empty quantity to 1, drops non-tool category', () => {
    const state = changeItemType(index, changeCategory(index, form({ quantity: '' }), 'Schrauben'), 'tool');
    expect(state).toMatchObject({
      item_type: 'tool',
      category: '',
      unit: 'Stk',
      quantity: '1',
      stock_level: null,
    });
  });

  it('same type changes nothing', () => {
    const state = form();
    expect(changeItemType(index, state, 'part')).toBe(state);
  });
});

describe('itemToForm', () => {
  const item = makeItem({
    id: 7,
    name: 'Zylinderkopfschraube M3×10',
    category: 'Schrauben',
    quantity: 180,
    min_quantity: 50,
    notes: 'ISO 4762',
    attributes: { gewinde: 'M3', laenge_mm: 10, schluesselweite_mm: 2.5, magnetisch: false },
  });

  it('splits attributes into template fields and free attributes', () => {
    const state = itemToForm(index, item);
    expect(state.fields).toEqual({ gewinde: 'M3', laenge_mm: '10' });
    expect(state.extras.map((e) => [e.key, e.value])).toEqual([
      ['schluesselweite_mm', '2,5'],
      ['magnetisch', 'false'],
    ]);
    expect(state).toMatchObject({
      quantity: '180',
      min_quantity: '50',
      notes: 'ISO 4762',
      autoStockMode: false,
    });
  });

  it('saved unchanged gives the same values (without quantity)', () => {
    const { payload, errors } = formToPayload(index, itemToForm(index, item), item);
    expect(hasErrors(errors)).toBe(false);
    expect(payload).toMatchObject({
      name: item.name,
      category: 'Schrauben',
      min_quantity: 50,
      notes: 'ISO 4762',
    });
    expect(payload.attributes).toEqual({
      gewinde: 'M3',
      laenge_mm: 10,
      schluesselweite_mm: 2.5,
      magnetisch: 'false',
    });
    expect('quantity' in payload).toBe(false);
  });
});

describe('price', () => {
  it('empty = null, comma number is read', () => {
    expect(formToPayload(index, form()).payload.price).toBeNull();
    expect(formToPayload(index, form({ price: '0,12' })).payload.price).toBe(0.12);
    expect(formToPayload(index, form({ price: ' 24.99 ' })).payload.price).toBe(24.99);
  });

  it('invalid, negative or too high: error on the field', () => {
    expect(formToPayload(index, form({ price: 'teuer' })).errors.price).toBe('Bitte eine Zahl eingeben');
    expect(formToPayload(index, form({ price: '-1' })).errors.price).toBe('Darf nicht negativ sein');
    expect(formToPayload(index, form({ price: '2000000' })).errors.price).toBe('Preis ist zu hoch');
  });

  it('also applies to estimated stock and to filament', () => {
    const estimated = setStockMode(form({ category: 'Schrauben', price: '0,05' }), 'estimate');
    expect(formToPayload(index, estimated).payload.price).toBe(0.05);
    const filament = { ...emptyForm(index, { item_type: 'filament' }), name: 'PLA', price: '19,99' };
    expect(formToPayload(index, filament).payload).toMatchObject({ price: 19.99, unit: 'g' });
  });

  it('editing: an existing price goes into the form and comes back unchanged', () => {
    const item = makeItem({ id: 3, name: 'Lager', price: 0.45 });
    const state = itemToForm(index, item);
    expect(state.price).toBe('0,45');
    expect(formToPayload(index, state, item).payload.price).toBe(0.45);
    expect(itemToForm(index, makeItem({ id: 4, name: 'Ohne' })).price).toBe('');
  });
});

describe('formToPayload', () => {
  it('checks name and quantities', () => {
    const { errors } = formToPayload(index, form({ name: '  ', quantity: 'viel', min_quantity: '-1' }));
    expect(errors).toEqual({
      name: 'Name darf nicht leer sein',
      quantity: 'Bitte eine Zahl eingeben',
      min_quantity: 'Darf nicht negativ sein',
    });
  });

  it('reads comma numbers, an empty quantity is 0, an empty minimum stock null', () => {
    expect(formToPayload(index, form({ quantity: '1,5', min_quantity: '0,5' })).payload).toMatchObject({
      quantity: 1.5,
      min_quantity: 0.5,
    });
    expect(formToPayload(index, form()).payload).toMatchObject({ quantity: 0, min_quantity: null });
  });

  it('defaults: category Sonstiges (part) or Werkzeug (tool), unit Stk, empty note null', () => {
    const { payload } = formToPayload(index, form({ unit: ' ', notes: '  ' }));
    expect(payload).toMatchObject({ category: 'Sonstiges', unit: 'Stk', notes: null, stock_level: null });

    const tool = { ...emptyForm(index, { item_type: 'tool' }), name: 'Multimeter' };
    expect(formToPayload(index, tool).payload).toMatchObject({
      item_type: 'tool',
      category: 'Werkzeug',
      quantity: 1,
      unit: 'Stk',
      stock_level: null,
    });
  });

  it('estimated: send the level, neither check nor send quantity and minimum stock', () => {
    const state = setStockMode(
      form({ category: 'Schrauben', quantity: 'quatsch', min_quantity: 'x' }),
      'estimate',
    );
    const { payload, errors } = formToPayload(index, state);
    expect(hasErrors(errors)).toBe(false);
    expect(payload.stock_level).toBe('medium');
    expect('quantity' in payload).toBe(false);
  });

  it('editing: send the quantity only if it changed', () => {
    const original = makeItem({ id: 1, name: 'Teil', quantity: 20 });
    expect('quantity' in formToPayload(index, itemToForm(index, original), original).payload).toBe(false);
    const changed = { ...itemToForm(index, original), quantity: '25' };
    expect(formToPayload(index, changed, original).payload.quantity).toBe(25);
  });

  it('filament with both weights: the server computes the quantity', () => {
    const state = {
      ...emptyForm(index, { item_type: 'filament' }),
      name: 'PLA',
      quantity: '500',
      fields: { nenngewicht_g: '1000', leergewicht_g: '230', bruttogewicht_g: '1230', farbe_hex: '#ff8800' },
    };
    expect(quantityFromWeights(index, state)).toBe(true);
    const { payload } = formToPayload(index, state);
    expect('quantity' in payload).toBe(false);
    expect(payload).toMatchObject({ unit: 'g', stock_level: null });
    expect(payload.attributes).toMatchObject({
      leergewicht_g: 230,
      bruttogewicht_g: 1230,
      farbe_hex: '#FF8800',
    });
  });

  it('reports errors in template fields and free attributes', () => {
    const state = {
      ...changeCategory(index, form(), 'Schrauben'),
      fields: { laenge_mm: 'zehn', gewinde: 'M3' },
      extras: [
        newExtra('Gewinde', 'M4'),
        newExtra('', 'ohne Name'),
        newExtra('', ''),
        newExtra('Schlüsselweite (mm)', '2,5'),
      ],
    };
    const [duplicate, unnamed, empty, ok] = state.extras;
    const { payload, errors } = formToPayload(index, state);
    expect(errors[`fields.laenge_mm`]).toBe('Bitte eine Zahl eingeben');
    expect(errors[`extras.${duplicate?.id}`]).toBe('„gewinde“ gibt es schon');
    expect(errors[`extras.${unnamed?.id}`]).toBe('Bitte einen Namen angeben');
    expect(errors[`extras.${empty?.id}`]).toBeUndefined();
    expect(errors[`extras.${ok?.id}`]).toBeUndefined();
    expect(payload.attributes).toEqual({ gewinde: 'M3', schluesselweite_mm: 2.5 });
  });

  it('checks colour values', () => {
    const state = {
      ...emptyForm(index, { item_type: 'filament' }),
      name: 'PLA',
      fields: { farbe_hex: 'orange' },
    };
    expect(formToPayload(index, state).errors['fields.farbe_hex']).toBe('Farbwert wie #1A1A1A');
  });
});

describe('spool empty weight', () => {
  const filament = () => emptyForm(index, { item_type: 'filament' });

  it('presets the empty weight for the manufacturer and follows a change', () => {
    let state = changeField(filament(), 'hersteller', 'Bambu');
    expect(state.fields.leergewicht_g).toBe('');
    state = changeField(state, 'hersteller', 'Bambu Lab');
    expect(state.fields.leergewicht_g).toBe('256');
    state = changeField(state, 'hersteller', 'Creality');
    expect(state.fields.leergewicht_g).toBe('140');
    state = changeField(state, 'hersteller', 'Eigenmarke');
    expect(state.fields.leergewicht_g).toBe('');
  });

  it('does not overwrite a manually entered empty weight', () => {
    let state = changeField(filament(), 'leergewicht_g', '198');
    state = changeField(state, 'hersteller', 'Bambu Lab');
    expect(state.fields.leergewicht_g).toBe('198');
  });

  it('several spool types: no preset, choice by chip; afterwards it follows the manufacturer again', () => {
    let state = changeField(filament(), 'hersteller', 'Inland');
    expect(state.fields.leergewicht_g).toBe('');
    state = pickSpoolWeight(state, 142);
    expect(state.fields.leergewicht_g).toBe('142');
    state = changeField(state, 'hersteller', 'SunLu');
    expect(state.fields.leergewicht_g).toBe('133');
  });

  it('only for filament', () => {
    const state = changeField(form(), 'hersteller', 'Bambu Lab');
    expect(state.fields.leergewicht_g).toBeUndefined();
  });
});

describe('fieldSuggestions', () => {
  const items = [
    makeItem({
      id: 1,
      name: 'A',
      item_type: 'filament',
      category: 'Filament',
      attributes: { hersteller: 'Geeetech' },
    }),
    makeItem({
      id: 2,
      name: 'B',
      item_type: 'filament',
      category: 'Filament',
      attributes: { hersteller: 'ESUN' },
    }),
    makeItem({ id: 3, name: 'C', category: 'Schrauben', attributes: { norm: 'ISO 4762' } }),
    makeItem({ id: 4, name: 'D', category: 'Muttern', attributes: { norm: 'DIN 934' } }),
  ];

  it('manufacturer: spool list plus used values, without duplicates', () => {
    const template = templateFor(index, { item_type: 'filament', category: 'Filament' });
    const hersteller = fieldSuggestions(items, template, 'filament').hersteller ?? [];
    expect(hersteller).toContain('Bambu Lab');
    expect(hersteller).toContain('Geeetech');
    expect(hersteller.filter((h) => h.toLowerCase() === 'esun')).toEqual(['eSun']);
  });

  it('text fields: only values of the same category', () => {
    const template = templateFor(index, { item_type: 'part', category: 'Schrauben' });
    expect(fieldSuggestions(items, template, 'part')).toEqual({ norm: ['ISO 4762'] });
  });
});

describe('automatic filament name', () => {
  const filament = () => emptyForm(index, { item_type: 'filament' });
  const fill = (state: ItemFormState, values: Record<string, string>) =>
    Object.entries(values).reduce((s, [key, value]) => changeField(s, key, value), state);

  it('follows material, Zusatz and colour and is saved that way', () => {
    let state = fill(filament(), { material: 'PLA', zusatz: 'Basic', farbe_name: 'Weiß' });
    expect(effectiveName(state)).toBe('PLA Basic Weiß');
    state = changeField(state, 'farbe_name', 'Schwarz');
    expect(effectiveName(state)).toBe('PLA Basic Schwarz');
    expect(formToPayload(index, state).payload.name).toBe('PLA Basic Schwarz');
  });

  it('without material and colour: error on the name with a hint', () => {
    const { errors } = formToPayload(index, filament());
    expect(errors.name).toBe('Material oder Farbe eintragen, daraus entsteht der Name');
  });

  it('a name typed by hand stays until "Automatisch" is chosen', () => {
    let state = fill(filament(), { material: 'TPU', farbe_name: 'Schwarz' });
    state = changeName(state, 'TPU for AMS (68D)');
    state = changeField(state, 'farbe_name', 'Weiß');
    expect(effectiveName(state)).toBe('TPU for AMS (68D)');
    expect(generatedName(state)).toBe('TPU Weiß');

    state = resetAutoName(state);
    expect(state.autoName).toBe(true);
    expect(effectiveName(state)).toBe('TPU Weiß');
  });

  it('editing and duplicating: automatic only if the name matches the rule', () => {
    const attributes = { material: 'PLA', zusatz: 'Basic', farbe_name: 'Weiß', nenngewicht_g: 1000 };
    const regular = makeItem({
      id: 3,
      name: 'PLA Basic Weiß',
      item_type: 'filament',
      category: 'Filament',
      attributes,
    });
    const special = makeItem({ ...regular, name: 'PLA Basic Weiß (Reste)' });

    const duplicate = changeField(itemToForm(index, regular), 'farbe_name', 'Rot');
    expect(duplicate.autoName).toBe(true);
    expect(effectiveName(duplicate)).toBe('PLA Basic Rot');

    const kept = changeField(itemToForm(index, special), 'farbe_name', 'Rot');
    expect(kept.autoName).toBe(false);
    expect(effectiveName(kept)).toBe('PLA Basic Weiß (Reste)');
  });

  it('without a Zusatz field in the template a free attribute counts', () => {
    const state = {
      ...fill(filament(), { material: 'PLA', farbe_name: 'Gelb' }),
      extras: [newExtra('Zusatz', 'Lite')],
    };
    expect(generatedName(state)).toBe('PLA Lite Gelb');
  });

  it('only for filament; when switching to component the displayed name stays', () => {
    const part = form({ name: '' });
    expect(generatedName({ ...part, fields: { material: 'PLA' } })).toBe('');

    const state = fill(filament(), { material: 'PETG', zusatz: 'Matte', farbe_name: 'Grau' });
    const switched = changeItemType(index, state, 'part');
    expect(switched.name).toBe('PETG Matte Grau');
    expect(effectiveName(switched)).toBe('PETG Matte Grau');
  });

  it('components keep the typed name', () => {
    const state = changeName(emptyForm(index), 'Mutter M3');
    expect(effectiveName(state)).toBe('Mutter M3');
    expect(effectiveName(changeItemType(index, state, 'filament'))).toBe('Mutter M3');
  });
});

describe('spool fields', () => {
  const filament = (fields: Record<string, string>) => {
    const base = emptyForm(index, { item_type: 'filament' });
    return { ...base, fields: { ...base.fields, material: 'PLA', farbe_name: 'Weiß', ...fields } };
  };

  it('are template fields of every filament, with their labels', () => {
    const keys = templateFor(index, { item_type: 'filament', category: 'Filament' })?.fields.map(
      (f) => f.key,
    );
    expect(keys).toEqual(expect.arrayContaining(['nfc_uid', 'bambu_tray_uuid', 'tray_info_idx']));
    expect(index.knownField('bambu_tray_uuid')?.label).toBe('Bambu-Spulen-ID');
  });

  it('are sent in their stored form; empty ones are left out', () => {
    const { payload, errors } = formToPayload(
      index,
      filament({ nfc_uid: '04:a1:b2:c3:d4:e5:f6', bambu_tray_uuid: '', tray_info_idx: ' GFA00 ' }),
    );
    expect(hasErrors(errors)).toBe(false);
    expect(payload.attributes).toMatchObject({ nfc_uid: '04A1B2C3D4E5F6', tray_info_idx: 'GFA00' });
    expect(payload.attributes).not.toHaveProperty('bambu_tray_uuid');
  });

  it('an empty filament ID is not stored (the server derives it from the material)', () => {
    const { payload } = formToPayload(index, filament({ tray_info_idx: '' }));
    expect(payload.attributes).not.toHaveProperty('tray_info_idx');
  });

  it('invalid values are errors on their field, in the language of the UI', () => {
    const { errors } = formToPayload(
      index,
      filament({ nfc_uid: '04A1', bambu_tray_uuid: '0'.repeat(32), tray_info_idx: 'GF L99' }),
    );
    expect(errors['fields.nfc_uid']).toMatch(/NFC-Tag-UID/);
    expect(errors['fields.bambu_tray_uuid']).toMatch(/Bambu-Spulen-ID/);
    expect(errors['fields.tray_info_idx']).toMatch(/Bambu-Filament-ID/);
  });

  it('an item that becomes a part keeps them as free attributes, flagged as filament only', () => {
    const part = changeItemType(index, filament({ nfc_uid: '04A1B2C3D4E5F6' }), 'part');
    const extra = part.extras.find((e) => e.key === 'nfc_uid');
    expect(extra?.value).toBe('04A1B2C3D4E5F6');
    const { errors } = formToPayload(index, part);
    expect(errors[`extras.${extra?.id}`]).toMatch(/nur bei Filamentspulen/);
  });

  it('a spool field as a free attribute stays text', () => {
    // Digits only would otherwise become a number and lose leading zeros.
    const state = { ...filament({}), extras: [newExtra('tray_info_idx', '01234567')] };
    expect(formToPayload(index, state).payload.attributes?.tray_info_idx).toBe('01234567');
  });

  it('the NFC tag and the Bambu ID cannot be typed as free attributes of a spool (linked at the panel only)', () => {
    const nfc = newExtra('nfc_uid', '04A1B2C3D4E5F6');
    const tray = newExtra('bambu_tray_uuid', 'A'.repeat(32));
    const { payload, errors } = formToPayload(index, { ...filament({}), extras: [nfc, tray] });
    expect(errors[`extras.${nfc.id}`]).toMatch(/nfc_uid/);
    expect(errors[`extras.${tray.id}`]).toMatch(/bambu_tray_uuid/);
    expect(payload.attributes).not.toHaveProperty('nfc_uid');
    expect(payload.attributes).not.toHaveProperty('bambu_tray_uuid');
  });

  it('are no suggestions from other spools', () => {
    const items = [
      makeItem({
        id: 1,
        name: 'A',
        item_type: 'filament',
        category: 'Filament',
        attributes: { nfc_uid: '04A1B2C3D4E5F6', tray_info_idx: 'GFL99' },
      }),
    ];
    const template = templateFor(index, { item_type: 'filament', category: 'Filament' });
    const suggestions = fieldSuggestions(items, template, 'filament');
    expect(suggestions).not.toHaveProperty('nfc_uid');
    expect(suggestions).not.toHaveProperty('tray_info_idx');
  });

  it('editing: stored values come into the template fields and back unchanged', () => {
    const item = makeItem({
      id: 9,
      name: 'PLA Weiß',
      item_type: 'filament',
      category: 'Filament',
      unit: 'g',
      attributes: { material: 'PLA', farbe_name: 'Weiß', nfc_uid: '04A1B2C3D4E5F6' },
    });
    const state = itemToForm(index, item);
    expect(state.fields.nfc_uid).toBe('04A1B2C3D4E5F6');
    expect(state.extras).toEqual([]);
    expect(formToPayload(index, state, item).payload.attributes).toEqual(item.attributes);
  });

  describe('editing sends a spool field only when it changed (the bridge may link one meanwhile)', () => {
    const item = makeItem({
      id: 11,
      name: 'PLA Weiß',
      item_type: 'filament',
      category: 'Filament',
      unit: 'g',
      attributes: { material: 'PLA', farbe_name: 'Weiß', nfc_uid: '04A1B2C3D4E5F6', tray_info_idx: 'GFA00' },
    });

    it('unchanged spool fields are left out, the other attributes go along as a whole', () => {
      const state = changeField(itemToForm(index, item), 'farbe_name', 'Schwarz');
      const { patch, errors } = formToPatch(index, state, item);
      expect(hasErrors(errors)).toBe(false);
      expect(patch.attributes).toEqual({ material: 'PLA', farbe_name: 'Schwarz' });
    });

    it('a changed one is sent in its stored form, a cleared one as null', () => {
      let state = changeField(itemToForm(index, item), 'nfc_uid', '04:11:22:33:44:55:66');
      state = changeField(state, 'tray_info_idx', '');
      state = changeField(state, 'bambu_tray_uuid', 'a1b2c3d4e5f60718293a4b5c6d7e8f90');
      expect(formToPatch(index, state, item).patch.attributes).toEqual({
        material: 'PLA',
        farbe_name: 'Weiß',
        nfc_uid: '04112233445566',
        bambu_tray_uuid: 'A1B2C3D4E5F60718293A4B5C6D7E8F90',
        tray_info_idx: null,
      });
    });

    it('the other fields and the quantity rule are those of formToPayload', () => {
      const state = itemToForm(index, item);
      const { patch } = formToPatch(index, state, item);
      const { payload } = formToPayload(index, state, item);
      expect({ ...patch, attributes: undefined }).toEqual({ ...payload, attributes: undefined });
      expect('quantity' in patch).toBe(false);
    });

    it('an item that becomes a part must have its spool fields cleared, which removes them', () => {
      const part = changeItemType(index, itemToForm(index, item), 'part');
      expect(hasErrors(formToPatch(index, part, item).errors)).toBe(true);
      const cleared = {
        ...part,
        extras: part.extras.filter((e) => !['nfc_uid', 'tray_info_idx'].includes(e.key)),
      };
      const { patch, errors } = formToPatch(index, cleared, item);
      expect(hasErrors(errors)).toBe(false);
      expect(patch.attributes).toMatchObject({ nfc_uid: null, tray_info_idx: null });
    });
  });

  describe('editing sends the gross weight only when it changed (a booking may change it meanwhile)', () => {
    const spool = makeItem({
      id: 12,
      name: 'PLA Weiß',
      item_type: 'filament',
      category: 'Filament',
      unit: 'g',
      quantity: 1000,
      attributes: { material: 'PLA', farbe_name: 'Weiß', leergewicht_g: 200, bruttogewicht_g: 1200 },
    });

    it('an unchanged gross weight is left out, and so is the quantity', () => {
      const state = changeField(itemToForm(index, spool), 'leergewicht_g', '250');
      const { patch, errors } = formToPatch(index, state, spool);
      expect(hasErrors(errors)).toBe(false);
      expect(patch.attributes).toEqual({ material: 'PLA', farbe_name: 'Weiß', leergewicht_g: 250 });
      expect('quantity' in patch).toBe(false);
    });

    it('a gross weight typed in goes along', () => {
      const state = changeField(itemToForm(index, spool), 'bruttogewicht_g', '950,5');
      expect(formToPatch(index, state, spool).patch.attributes).toMatchObject({ bruttogewicht_g: 950.5 });
    });

    it('a spool that becomes a part keeps its gross weight as a free attribute', () => {
      const part = changeItemType(index, itemToForm(index, spool), 'part');
      const { patch, errors } = formToPatch(index, part, spool);
      expect(hasErrors(errors)).toBe(false);
      expect(patch.attributes).toMatchObject({ bruttogewicht_g: 1200, leergewicht_g: 200 });
    });
  });

  it('duplicating: the copy has no NFC UID and no Bambu spool ID (they are unique), the filament ID stays', () => {
    const item = makeItem({
      id: 10,
      name: 'PLA Weiß',
      item_type: 'filament',
      category: 'Filament',
      unit: 'g',
      attributes: {
        material: 'PLA',
        farbe_name: 'Weiß',
        nfc_uid: '04A1B2C3D4E5F6',
        bambu_tray_uuid: 'A1B2C3D4E5F60718293A4B5C6D7E8F90',
        tray_info_idx: 'GFA00',
      },
    });
    const state = duplicateToForm(index, item);
    expect(state.fields.nfc_uid ?? '').toBe('');
    expect(state.fields.bambu_tray_uuid ?? '').toBe('');
    expect(state.extras).toEqual([]);
    const { payload, errors } = formToPayload(index, state);
    expect(hasErrors(errors)).toBe(false);
    expect(payload.attributes).toEqual({ material: 'PLA', farbe_name: 'Weiß', tray_info_idx: 'GFA00' });
    expect(payload.name).toBe('PLA Weiß');
    // The source item is not changed.
    expect(item.attributes.nfc_uid).toBe('04A1B2C3D4E5F6');
  });
});
