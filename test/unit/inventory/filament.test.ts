import { describe, expect, it } from 'vitest';
import {
  filamentName,
  fillPercent,
  netWeight,
  numberAttribute,
  quantityFromAttributes,
  roundWeight,
  syncFilament,
} from '../../../src/shared/inventory/filament';

describe('netWeight', () => {
  it('ist brutto − leer', () => {
    expect(netWeight(1180, 250)).toBe(930);
    expect(netWeight(800, 250)).toBe(550);
  });

  it('wird nie negativ', () => {
    expect(netWeight(200, 250)).toBe(0);
  });

  it('rundet Gleitkomma-Reste weg', () => {
    expect(netWeight(250.3, 250.1)).toBe(0.2);
  });
});

describe('fillPercent', () => {
  it('berechnet den Füllstand', () => {
    expect(fillPercent(930, 1000)).toBe(93);
    expect(fillPercent(165, 1000)).toBeCloseTo(16.5);
  });

  it('begrenzt auf 0–100', () => {
    expect(fillPercent(1200, 1000)).toBe(100);
    expect(fillPercent(-5, 1000)).toBe(0);
  });

  it('liefert null ohne gültiges Nenngewicht', () => {
    expect(fillPercent(500, undefined)).toBeNull();
    expect(fillPercent(500, null)).toBeNull();
    expect(fillPercent(500, 0)).toBeNull();
  });
});

describe('numberAttribute', () => {
  it('liest Zahlen und numerische Strings', () => {
    expect(numberAttribute({ a: 250 }, 'a')).toBe(250);
    expect(numberAttribute({ a: '250' }, 'a')).toBe(250);
    expect(numberAttribute({ a: '1,75' }, 'a')).toBe(1.75);
  });

  it('ignoriert alles andere', () => {
    expect(numberAttribute({ a: 'viel' }, 'a')).toBeUndefined();
    expect(numberAttribute({ a: true }, 'a')).toBeUndefined();
    expect(numberAttribute({ a: '' }, 'a')).toBeUndefined();
    expect(numberAttribute({}, 'a')).toBeUndefined();
  });
});

describe('quantityFromAttributes', () => {
  it('braucht Leer- und Bruttogewicht', () => {
    expect(quantityFromAttributes({ leergewicht_g: 250, bruttogewicht_g: 1180 })).toBe(930);
    expect(quantityFromAttributes({ leergewicht_g: 250 })).toBeUndefined();
    expect(quantityFromAttributes({ bruttogewicht_g: 1180 })).toBeUndefined();
  });
});

describe('syncFilament', () => {
  it('setzt bruttogewicht_g = leergewicht_g + quantity', () => {
    const attrs = { material: 'PLA', leergewicht_g: 230, bruttogewicht_g: 395 };
    expect(syncFilament(attrs, 150)).toEqual({ material: 'PLA', leergewicht_g: 230, bruttogewicht_g: 380 });
  });

  it('lässt die Attribute ohne Leergewicht unverändert', () => {
    const attrs = { material: 'PLA', bruttogewicht_g: 395 };
    expect(syncFilament(attrs, 150)).toBe(attrs);
  });

  it('verändert das Eingabeobjekt nicht', () => {
    const attrs = { leergewicht_g: 230, bruttogewicht_g: 395 };
    syncFilament(attrs, 100);
    expect(attrs.bruttogewicht_g).toBe(395);
  });
});

describe('roundWeight', () => {
  it('rundet auf 2 Nachkommastellen', () => {
    expect(roundWeight(0.1 + 0.2)).toBe(0.3);
    expect(roundWeight(12.345678)).toBe(12.35);
  });
});

describe('filamentName', () => {
  it('Material, Zusatz und Farbe in dieser Reihenfolge', () => {
    expect(
      filamentName({ material: 'PLA', zusatz: 'Basic', farbe_name: 'Weiß', hersteller: 'Bambu Lab' }, 'de'),
    ).toBe('PLA Basic Weiß');
    expect(filamentName({ material: 'PLA Matte', farbe_name: 'Schwarz' }, 'de')).toBe('PLA Matte Schwarz');
  });

  it('leere Angaben fallen weg, Leerzeichen werden bereinigt', () => {
    expect(filamentName({ material: ' PETG ', zusatz: '', farbe_name: 'Marble  White' }, 'de')).toBe(
      'PETG Marble White',
    );
    expect(filamentName({ farbe_name: 'Rot' }, 'de')).toBe('Rot');
    expect(filamentName({ durchmesser_mm: 1.75 }, 'de')).toBe('');
  });

  it('Zahlen im Format der Sprache, Wahrheitswerte zählen nicht', () => {
    expect(filamentName({ material: 'TPU', zusatz: 95, farbe_name: true }, 'de')).toBe('TPU 95');
    expect(filamentName({ material: 'PLA', zusatz: 1.5 }, 'de')).toBe('PLA 1,5');
    expect(filamentName({ material: 'PLA', zusatz: 1.5 }, 'en')).toBe('PLA 1.5');
  });
});
