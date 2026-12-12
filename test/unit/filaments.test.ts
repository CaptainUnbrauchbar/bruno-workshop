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
} from '../../src/shared/filaments';

describe('Materialkatalog', () => {
  it('jedes Material hat Vor- und Nachteile, Dichte und Preis', () => {
    for (const m of MATERIALS) {
      expect(m.pros.length, m.key).toBeGreaterThan(0);
      expect(m.cons.length, m.key).toBeGreaterThan(0);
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
    expect(formatEuroRange({ min: 0.25, max: 0.5 })).toBe('0,25–0,50\u00a0€');
    expect(formatEuroRange({ min: 0.251, max: 0.249 })).toBe('0,25\u00a0€');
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
