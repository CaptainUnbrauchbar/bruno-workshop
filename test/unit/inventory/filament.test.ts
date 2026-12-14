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
  it('is gross − empty', () => {
    expect(netWeight(1180, 250)).toBe(930);
    expect(netWeight(800, 250)).toBe(550);
  });

  it('never becomes negative', () => {
    expect(netWeight(200, 250)).toBe(0);
  });

  it('rounds away floating-point remainders', () => {
    expect(netWeight(250.3, 250.1)).toBe(0.2);
  });
});

describe('fillPercent', () => {
  it('computes the fill level', () => {
    expect(fillPercent(930, 1000)).toBe(93);
    expect(fillPercent(165, 1000)).toBeCloseTo(16.5);
  });

  it('is limited to 0–100', () => {
    expect(fillPercent(1200, 1000)).toBe(100);
    expect(fillPercent(-5, 1000)).toBe(0);
  });

  it('returns null without a valid nominal weight', () => {
    expect(fillPercent(500, undefined)).toBeNull();
    expect(fillPercent(500, null)).toBeNull();
    expect(fillPercent(500, 0)).toBeNull();
  });
});

describe('numberAttribute', () => {
  it('reads numbers and numeric strings', () => {
    expect(numberAttribute({ a: 250 }, 'a')).toBe(250);
    expect(numberAttribute({ a: '250' }, 'a')).toBe(250);
    expect(numberAttribute({ a: '1,75' }, 'a')).toBe(1.75);
  });

  it('ignores everything else', () => {
    expect(numberAttribute({ a: 'viel' }, 'a')).toBeUndefined();
    expect(numberAttribute({ a: true }, 'a')).toBeUndefined();
    expect(numberAttribute({ a: '' }, 'a')).toBeUndefined();
    expect(numberAttribute({}, 'a')).toBeUndefined();
  });
});

describe('quantityFromAttributes', () => {
  it('needs empty and gross weight', () => {
    expect(quantityFromAttributes({ leergewicht_g: 250, bruttogewicht_g: 1180 })).toBe(930);
    expect(quantityFromAttributes({ leergewicht_g: 250 })).toBeUndefined();
    expect(quantityFromAttributes({ bruttogewicht_g: 1180 })).toBeUndefined();
  });
});

describe('syncFilament', () => {
  it('sets bruttogewicht_g = leergewicht_g + quantity', () => {
    const attrs = { material: 'PLA', leergewicht_g: 230, bruttogewicht_g: 395 };
    expect(syncFilament(attrs, 150)).toEqual({ material: 'PLA', leergewicht_g: 230, bruttogewicht_g: 380 });
  });

  it('leaves the attributes unchanged without an empty weight', () => {
    const attrs = { material: 'PLA', bruttogewicht_g: 395 };
    expect(syncFilament(attrs, 150)).toBe(attrs);
  });

  it('does not modify the input object', () => {
    const attrs = { leergewicht_g: 230, bruttogewicht_g: 395 };
    syncFilament(attrs, 100);
    expect(attrs.bruttogewicht_g).toBe(395);
  });
});

describe('roundWeight', () => {
  it('rounds to 2 decimal places', () => {
    expect(roundWeight(0.1 + 0.2)).toBe(0.3);
    expect(roundWeight(12.345678)).toBe(12.35);
  });
});

describe('filamentName', () => {
  it('material, Zusatz and colour in this order', () => {
    expect(
      filamentName({ material: 'PLA', zusatz: 'Basic', farbe_name: 'Weiß', hersteller: 'Bambu Lab' }, 'de'),
    ).toBe('PLA Basic Weiß');
    expect(filamentName({ material: 'PLA Matte', farbe_name: 'Schwarz' }, 'de')).toBe('PLA Matte Schwarz');
  });

  it('empty parts are dropped, whitespace is cleaned up', () => {
    expect(filamentName({ material: ' PETG ', zusatz: '', farbe_name: 'Marble  White' }, 'de')).toBe(
      'PETG Marble White',
    );
    expect(filamentName({ farbe_name: 'Rot' }, 'de')).toBe('Rot');
    expect(filamentName({ durchmesser_mm: 1.75 }, 'de')).toBe('');
  });

  it('numbers in the format of the language, boolean values do not count', () => {
    expect(filamentName({ material: 'TPU', zusatz: 95, farbe_name: true }, 'de')).toBe('TPU 95');
    expect(filamentName({ material: 'PLA', zusatz: 1.5 }, 'de')).toBe('PLA 1,5');
    expect(filamentName({ material: 'PLA', zusatz: 1.5 }, 'en')).toBe('PLA 1.5');
  });
});
