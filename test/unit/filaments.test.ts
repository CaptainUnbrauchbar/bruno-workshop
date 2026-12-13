import { describe, expect, it } from 'vitest';
import {
  MATERIALS,
  estimateCost,
  estimateGrams,
  filamentCost,
  findMaterial,
  formatEuroRange,
  formatGramRange,
  spoolPricePerKg,
  variantPros,
} from '../../src/shared/filaments';
import { de } from '../../src/client/i18n/de';
import { en } from '../../src/client/i18n/en';

describe('Materialkatalog', () => {
  it('jedes Material hat in beiden Sprachen Vor- und Nachteile, dazu Dichte und Preis', () => {
    for (const m of MATERIALS) {
      for (const texts of [de.materials[m.key], en.materials[m.key]]) {
        expect(texts.summary, m.key).not.toBe('');
        expect(texts.pros.length, m.key).toBeGreaterThan(0);
        expect(texts.cons.length, m.key).toBeGreaterThan(0);
      }
      expect(m.density, m.key).toBeGreaterThan(0.9);
      expect(m.typicalEurPerKg, m.key).toBeGreaterThan(0);
    }
  });

  it('findet Materialien unabhängig von Schreibweise', () => {
    expect(findMaterial('petg')?.key).toBe('PETG');
    expect(findMaterial(' PLA+ ')?.key).toBe('PLA');
    expect(findMaterial('egal')).toBeUndefined();
    expect(findMaterial(null)).toBeUndefined();
  });

  it('Varianten zum Grundmaterial, eigenständige Materialien nicht', () => {
    expect(findMaterial('PETG Matte')?.key).toBe('PETG');
    expect(findMaterial('PETG-HF')?.key).toBe('PETG');
    expect(findMaterial('PLA Silk')?.key).toBe('PLA');
    // Früher fälschlich ASA bzw. PC, weil der Name damit beginnt
    expect(findMaterial('ASA-CF')?.key).toBe('ASA-CF');
    expect(findMaterial('PC-ABS')?.key).toBe('PC-ABS');
    expect(findMaterial('pc abs')?.key).toBe('PC-ABS');
    expect(findMaterial('PCTG')?.key).toBe('PCTG');
    expect(findMaterial('PPA-CF')?.key).toBe('PPA-CF');
    expect(findMaterial('PAHT-CF')?.key).toBe('PA-CF');
    expect(findMaterial('PETG-CF Matte')?.key).toBe('PETG-CF');
    // Nach dem Katalognamen ein Buchstabe: kein Treffer
    expect(findMaterial('PCX')).toBeUndefined();
    expect(findMaterial('PEEK')).toBeUndefined();
  });

  it('Varianten bringen eigene Vorteile mit (Pluspunkt statt Hinweistext)', () => {
    const petg = findMaterial('PETG')!;
    const pla = findMaterial('PLA')!;
    expect(variantPros('PETG Matte', petg)).toEqual(['matte']);
    expect(variantPros('PLA Matt', pla)).toEqual(['matte']);
    expect(variantPros('PLA Silk', pla)).toEqual(['silk']);
    expect(variantPros('PETG-HF', petg)).toEqual(['highFlow']);
    expect(variantPros('PETG', petg)).toEqual([]);
    expect(variantPros('PLA+', pla)).toEqual([]);
  });

  it('Namen im Katalog sind eindeutig', () => {
    const names = MATERIALS.flatMap((m) => [m.key, ...(m.aliases ?? [])].map((n) => n.toLowerCase()));
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('Schätzung', () => {
  it('Gewicht als Spanne aus Volumen und Dichte', () => {
    const grams = estimateGrams(10, 1.24);
    expect(grams.min).toBeCloseTo(3.72);
    expect(grams.max).toBeCloseTo(7.44);
    expect(formatGramRange(grams)).toBe('4–7 g');
  });

  it('Kosten aus Gramm und Preis je kg', () => {
    expect(estimateCost({ min: 10, max: 20 }, 25)).toEqual({ min: 0.25, max: 0.5 });
    // Intl setzt ein geschütztes Leerzeichen vor das Euro-Zeichen
    expect(formatEuroRange({ min: 0.25, max: 0.5 }, 'de')).toBe('0,25–0,50\u00a0€');
    expect(formatEuroRange({ min: 0.251, max: 0.249 }, 'de')).toBe('0,25\u00a0€');
    expect(formatEuroRange({ min: 0.25, max: 0.5 }, 'en')).toBe('€0.25–0.50');
    expect(formatEuroRange({ min: 1234.5, max: 2000 }, 'de')).toBe('1.234,50–2.000,00\u00a0€');
    expect(filamentCost(25, 22.99)).toBe(0.57);
  });

  it('Preis je kg wie in der Inventar-App', () => {
    expect(spoolPricePerKg(22.99, 1000)).toBe(22.99);
    expect(spoolPricePerKg(15, 750)).toBe(20);
    expect(spoolPricePerKg(null, 1000)).toBeNull();
    expect(spoolPricePerKg(20, null)).toBeNull();
    expect(spoolPricePerKg(20, 0)).toBeNull();
  });
});
