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

describe('material catalogue', () => {
  it('every material has pros and cons in both languages, plus density and price', () => {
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

  it('finds materials regardless of spelling', () => {
    expect(findMaterial('petg')?.key).toBe('PETG');
    expect(findMaterial(' PLA+ ')?.key).toBe('PLA');
    expect(findMaterial('egal')).toBeUndefined();
    expect(findMaterial(null)).toBeUndefined();
  });

  it('variants of the base material, standalone materials not', () => {
    expect(findMaterial('PETG Matte')?.key).toBe('PETG');
    expect(findMaterial('PETG-HF')?.key).toBe('PETG');
    expect(findMaterial('PLA Silk')?.key).toBe('PLA');
    // Used to be wrongly ASA or PC because the name begins with it
    expect(findMaterial('ASA-CF')?.key).toBe('ASA-CF');
    expect(findMaterial('PC-ABS')?.key).toBe('PC-ABS');
    expect(findMaterial('pc abs')?.key).toBe('PC-ABS');
    expect(findMaterial('PCTG')?.key).toBe('PCTG');
    expect(findMaterial('PPA-CF')?.key).toBe('PPA-CF');
    expect(findMaterial('PAHT-CF')?.key).toBe('PA-CF');
    expect(findMaterial('PETG-CF Matte')?.key).toBe('PETG-CF');
    // A letter after the catalogue name: no match
    expect(findMaterial('PCX')).toBeUndefined();
    expect(findMaterial('PEEK')).toBeUndefined();
  });

  it('variants bring their own advantages (plus point instead of hint text)', () => {
    const petg = findMaterial('PETG')!;
    const pla = findMaterial('PLA')!;
    expect(variantPros('PETG Matte', petg)).toEqual(['matte']);
    expect(variantPros('PLA Matt', pla)).toEqual(['matte']);
    expect(variantPros('PLA Silk', pla)).toEqual(['silk']);
    expect(variantPros('PETG-HF', petg)).toEqual(['highFlow']);
    expect(variantPros('PETG', petg)).toEqual([]);
    expect(variantPros('PLA+', pla)).toEqual([]);
  });

  it('names in the catalogue are unique', () => {
    const names = MATERIALS.flatMap((m) => [m.key, ...(m.aliases ?? [])].map((n) => n.toLowerCase()));
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('estimate', () => {
  it('weight as a range from volume and density', () => {
    const grams = estimateGrams(10, 1.24);
    expect(grams.min).toBeCloseTo(3.72);
    expect(grams.max).toBeCloseTo(7.44);
    expect(formatGramRange(grams)).toBe('4–7 g');
  });

  it('cost from grams and price per kg', () => {
    expect(estimateCost({ min: 10, max: 20 }, 25)).toEqual({ min: 0.25, max: 0.5 });
    // Intl puts a non-breaking space before the euro sign
    expect(formatEuroRange({ min: 0.25, max: 0.5 }, 'de')).toBe('0,25–0,50\u00a0€');
    expect(formatEuroRange({ min: 0.251, max: 0.249 }, 'de')).toBe('0,25\u00a0€');
    expect(formatEuroRange({ min: 0.25, max: 0.5 }, 'en')).toBe('€0.25–0.50');
    expect(formatEuroRange({ min: 1234.5, max: 2000 }, 'de')).toBe('1.234,50–2.000,00\u00a0€');
    expect(filamentCost(25, 22.99)).toBe(0.57);
  });

  it('price per kg as in the former inventory app', () => {
    expect(spoolPricePerKg(22.99, 1000)).toBe(22.99);
    expect(spoolPricePerKg(15, 750)).toBe(20);
    expect(spoolPricePerKg(null, 1000)).toBeNull();
    expect(spoolPricePerKg(20, null)).toBeNull();
    expect(spoolPricePerKg(20, 0)).toBeNull();
  });
});
