import { describe, expect, it } from 'vitest';
import './setup';
import {
  changeCategory,
  changeField,
  changeItemType,
  changeName,
  effectiveName,
  emptyForm,
  fieldSuggestions,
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
  it('Bauteil: gezählt, Einheit Stk, keine Felder', () => {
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

  it('Filament: Kategorie Filament, Einheit g, Standardwerte als Eingabetext', () => {
    const state = emptyForm(index, { item_type: 'filament' });
    expect(state).toMatchObject({ category: 'Filament', unit: 'g', stock_level: null });
    expect(state.fields).toEqual({ durchmesser_mm: '1,75', nenngewicht_g: '1000' });
  });

  it('Kleinteil-Kategorien starten geschätzt mit „Mittel“', () => {
    expect(emptyForm(index, { category: 'Schrauben' }).stock_level).toBe('medium');
    expect(emptyForm(index, { category: 'Lager' }).stock_level).toBeNull();
  });
});

describe('changeCategory', () => {
  it('unbekannte Felder wandern zu den freien Attributen und zurück', () => {
    let state = changeCategory(index, form(), 'Schrauben');
    state = { ...state, fields: { ...state.fields, gewinde: 'M3', kopfform: 'Senkkopf', norm: '' } };

    state = changeCategory(index, state, 'Muttern');
    expect(state.fields.gewinde).toBe('M3');
    expect(state.fields.kopfform).toBeUndefined();
    // Leere Felder gehen verloren, gefüllte bleiben als freie Attribute erhalten.
    expect(state.extras.map((e) => [e.key, e.value])).toEqual([['kopfform', 'Senkkopf']]);

    state = changeCategory(index, state, 'Schrauben');
    expect(state.fields.kopfform).toBe('Senkkopf');
    expect(state.extras).toEqual([]);
  });

  it('übernimmt freie Attribute mit passendem Namen in Vorlagenfelder', () => {
    const state = changeCategory(index, form({ extras: [newExtra('Länge (mm)', '12')] }), 'Schrauben');
    expect(state.fields.laenge_mm).toBe('12');
    expect(state.extras).toEqual([]);
  });

  it('Einheit folgt der Kategorie nur, solange sie Standard ist', () => {
    expect(changeCategory(index, form({ unit: 'Stk' }), 'Schrauben').unit).toBe('Stk');
    expect(changeCategory(index, form({ unit: 'Pack' }), 'Schrauben').unit).toBe('Pack');
    expect(changeCategory(index, form({ unit: '' }), 'Lager').unit).toBe('Stk');
  });

  it('Zählen/Schätzen folgt der Vorlage, solange man nicht selbst umschaltet', () => {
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
  it('Schätzen behält eine gewählte Stufe, Zählen setzt sie zurück', () => {
    expect(setStockMode(form(), 'estimate')).toMatchObject({ stock_level: 'medium', autoStockMode: false });
    expect(setStockMode(form({ stock_level: 'low' }), 'estimate').stock_level).toBe('low');
    expect(setStockMode(form({ stock_level: 'low' }), 'count').stock_level).toBeNull();
  });
});

describe('changeItemType', () => {
  it('zu Filament: Vorlage, Einheit g, nie geschätzt', () => {
    const state = changeItemType(index, changeCategory(index, form(), 'Schrauben'), 'filament');
    expect(state).toMatchObject({
      item_type: 'filament',
      category: 'Filament',
      unit: 'g',
      stock_level: null,
    });
    expect(state.fields.nenngewicht_g).toBe('1000');
  });

  it('zurück zu Bauteil: Kategorie leer, Einheit Stk', () => {
    const state = changeItemType(index, emptyForm(index, { item_type: 'filament' }), 'part');
    expect(state).toMatchObject({ item_type: 'part', category: '', unit: 'Stk' });
  });

  it('versehentlich Filament gewählt: unveränderte Standardwerte bleiben nicht hängen', () => {
    const filament = emptyForm(index, { item_type: 'filament' });
    expect(changeItemType(index, filament, 'part').extras).toEqual([]);

    const edited = { ...filament, fields: { ...filament.fields, durchmesser_mm: '2,85', material: 'PETG' } };
    const extras = changeItemType(index, edited, 'part').extras.map((e) => [e.key, e.value]);
    expect(extras).toEqual([
      ['durchmesser_mm', '2,85'],
      ['material', 'PETG'],
    ]);
  });

  it('gleicher Typ ändert nichts', () => {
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

  it('teilt Attribute in Vorlagenfelder und freie Attribute', () => {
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

  it('unverändert gespeichert ergibt dieselben Werte (ohne Menge)', () => {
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

describe('Preis', () => {
  it('leer = null, Komma-Zahl wird gelesen', () => {
    expect(formToPayload(index, form()).payload.price).toBeNull();
    expect(formToPayload(index, form({ price: '0,12' })).payload.price).toBe(0.12);
    expect(formToPayload(index, form({ price: ' 24.99 ' })).payload.price).toBe(24.99);
  });

  it('ungültig, negativ oder zu hoch: Fehler am Feld', () => {
    expect(formToPayload(index, form({ price: 'teuer' })).errors.price).toBe('Bitte eine Zahl eingeben');
    expect(formToPayload(index, form({ price: '-1' })).errors.price).toBe('Darf nicht negativ sein');
    expect(formToPayload(index, form({ price: '2000000' })).errors.price).toBe('Preis ist zu hoch');
  });

  it('gilt auch bei geschätztem Bestand und bei Filament', () => {
    const estimated = setStockMode(form({ category: 'Schrauben', price: '0,05' }), 'estimate');
    expect(formToPayload(index, estimated).payload.price).toBe(0.05);
    const filament = { ...emptyForm(index, { item_type: 'filament' }), name: 'PLA', price: '19,99' };
    expect(formToPayload(index, filament).payload).toMatchObject({ price: 19.99, unit: 'g' });
  });

  it('Bearbeiten: vorhandener Preis kommt ins Formular und unverändert zurück', () => {
    const item = makeItem({ id: 3, name: 'Lager', price: 0.45 });
    const state = itemToForm(index, item);
    expect(state.price).toBe('0,45');
    expect(formToPayload(index, state, item).payload.price).toBe(0.45);
    expect(itemToForm(index, makeItem({ id: 4, name: 'Ohne' })).price).toBe('');
  });
});

describe('formToPayload', () => {
  it('prüft Name und Mengen', () => {
    const { errors } = formToPayload(index, form({ name: '  ', quantity: 'viel', min_quantity: '-1' }));
    expect(errors).toEqual({
      name: 'Name darf nicht leer sein',
      quantity: 'Bitte eine Zahl eingeben',
      min_quantity: 'Darf nicht negativ sein',
    });
  });

  it('liest Komma-Zahlen, leere Menge ist 0, leerer Mindestbestand null', () => {
    expect(formToPayload(index, form({ quantity: '1,5', min_quantity: '0,5' })).payload).toMatchObject({
      quantity: 1.5,
      min_quantity: 0.5,
    });
    expect(formToPayload(index, form()).payload).toMatchObject({ quantity: 0, min_quantity: null });
  });

  it('Standardwerte: Kategorie Sonstiges, Einheit Stk, leere Notiz null', () => {
    const { payload } = formToPayload(index, form({ unit: ' ', notes: '  ' }));
    expect(payload).toMatchObject({ category: 'Sonstiges', unit: 'Stk', notes: null, stock_level: null });
  });

  it('geschätzt: Stufe senden, Menge und Mindestbestand weder prüfen noch senden', () => {
    const state = setStockMode(
      form({ category: 'Schrauben', quantity: 'quatsch', min_quantity: 'x' }),
      'estimate',
    );
    const { payload, errors } = formToPayload(index, state);
    expect(hasErrors(errors)).toBe(false);
    expect(payload.stock_level).toBe('medium');
    expect('quantity' in payload).toBe(false);
  });

  it('Bearbeiten: Menge nur senden, wenn sie sich geändert hat', () => {
    const original = makeItem({ id: 1, name: 'Teil', quantity: 20 });
    expect('quantity' in formToPayload(index, itemToForm(index, original), original).payload).toBe(false);
    const changed = { ...itemToForm(index, original), quantity: '25' };
    expect(formToPayload(index, changed, original).payload.quantity).toBe(25);
  });

  it('Filament mit beiden Gewichten: Menge rechnet der Server', () => {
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

  it('meldet Fehler in Vorlagenfeldern und freien Attributen', () => {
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

  it('prüft Farbwerte', () => {
    const state = {
      ...emptyForm(index, { item_type: 'filament' }),
      name: 'PLA',
      fields: { farbe_hex: 'orange' },
    };
    expect(formToPayload(index, state).errors['fields.farbe_hex']).toBe('Farbwert wie #1A1A1A');
  });
});

describe('Spulen-Leergewicht', () => {
  const filament = () => emptyForm(index, { item_type: 'filament' });

  it('belegt das Leergewicht beim Hersteller vor und folgt einem Wechsel', () => {
    let state = changeField(filament(), 'hersteller', 'Bambu');
    expect(state.fields.leergewicht_g).toBe('');
    state = changeField(state, 'hersteller', 'Bambu Lab');
    expect(state.fields.leergewicht_g).toBe('256');
    state = changeField(state, 'hersteller', 'Creality');
    expect(state.fields.leergewicht_g).toBe('140');
    state = changeField(state, 'hersteller', 'Eigenmarke');
    expect(state.fields.leergewicht_g).toBe('');
  });

  it('überschreibt kein von Hand eingetragenes Leergewicht', () => {
    let state = changeField(filament(), 'leergewicht_g', '198');
    state = changeField(state, 'hersteller', 'Bambu Lab');
    expect(state.fields.leergewicht_g).toBe('198');
  });

  it('mehrere Spulenarten: keine Vorbelegung, Auswahl per Chip; danach folgt es wieder dem Hersteller', () => {
    let state = changeField(filament(), 'hersteller', 'Inland');
    expect(state.fields.leergewicht_g).toBe('');
    state = pickSpoolWeight(state, 142);
    expect(state.fields.leergewicht_g).toBe('142');
    state = changeField(state, 'hersteller', 'SunLu');
    expect(state.fields.leergewicht_g).toBe('133');
  });

  it('nur beim Filament', () => {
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

  it('Hersteller: Spulenliste plus benutzte Werte, ohne Doppelte', () => {
    const template = templateFor(index, { item_type: 'filament', category: 'Filament' });
    const hersteller = fieldSuggestions(items, template, 'filament').hersteller ?? [];
    expect(hersteller).toContain('Bambu Lab');
    expect(hersteller).toContain('Geeetech');
    expect(hersteller.filter((h) => h.toLowerCase() === 'esun')).toEqual(['eSun']);
  });

  it('Textfelder: nur Werte derselben Kategorie', () => {
    const template = templateFor(index, { item_type: 'part', category: 'Schrauben' });
    expect(fieldSuggestions(items, template, 'part')).toEqual({ norm: ['ISO 4762'] });
  });
});

describe('Automatischer Filament-Name', () => {
  const filament = () => emptyForm(index, { item_type: 'filament' });
  const fill = (state: ItemFormState, values: Record<string, string>) =>
    Object.entries(values).reduce((s, [key, value]) => changeField(s, key, value), state);

  it('folgt Material, Zusatz und Farbe und wird so gespeichert', () => {
    let state = fill(filament(), { material: 'PLA', zusatz: 'Basic', farbe_name: 'Weiß' });
    expect(effectiveName(state)).toBe('PLA Basic Weiß');
    state = changeField(state, 'farbe_name', 'Schwarz');
    expect(effectiveName(state)).toBe('PLA Basic Schwarz');
    expect(formToPayload(index, state).payload.name).toBe('PLA Basic Schwarz');
  });

  it('ohne Material und Farbe: Fehler am Namen mit Hinweis', () => {
    const { errors } = formToPayload(index, filament());
    expect(errors.name).toBe('Material oder Farbe eintragen, daraus entsteht der Name');
  });

  it('selbst getippt bleibt der Name, bis man „Automatisch“ wählt', () => {
    let state = fill(filament(), { material: 'TPU', farbe_name: 'Schwarz' });
    state = changeName(state, 'TPU for AMS (68D)');
    state = changeField(state, 'farbe_name', 'Weiß');
    expect(effectiveName(state)).toBe('TPU for AMS (68D)');
    expect(generatedName(state)).toBe('TPU Weiß');

    state = resetAutoName(state);
    expect(state.autoName).toBe(true);
    expect(effectiveName(state)).toBe('TPU Weiß');
  });

  it('Bearbeiten und Duplizieren: automatisch nur, wenn der Name der Regel entspricht', () => {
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

  it('ohne Zusatz-Feld in der Vorlage zählt ein freies Attribut', () => {
    const state = {
      ...fill(filament(), { material: 'PLA', farbe_name: 'Gelb' }),
      extras: [newExtra('Zusatz', 'Lite')],
    };
    expect(generatedName(state)).toBe('PLA Lite Gelb');
  });

  it('nur bei Filament; beim Wechsel zu Bauteil bleibt der angezeigte Name stehen', () => {
    const part = form({ name: '' });
    expect(generatedName({ ...part, fields: { material: 'PLA' } })).toBe('');

    const state = fill(filament(), { material: 'PETG', zusatz: 'Matte', farbe_name: 'Grau' });
    const switched = changeItemType(index, state, 'part');
    expect(switched.name).toBe('PETG Matte Grau');
    expect(effectiveName(switched)).toBe('PETG Matte Grau');
  });

  it('Bauteile behalten den getippten Namen', () => {
    const state = changeName(emptyForm(index), 'Mutter M3');
    expect(effectiveName(state)).toBe('Mutter M3');
    expect(effectiveName(changeItemType(index, state, 'filament'))).toBe('Mutter M3');
  });
});
