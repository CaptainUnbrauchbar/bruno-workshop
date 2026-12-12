import { describe, expect, it } from 'vitest';
import { DEFAULT_DENSITY, densityOf, findMaterial } from '../../../src/shared/filaments';
import type { Spool } from '../../../src/shared/schemas';
import {
  CATALOG_OPTIONS,
  densityForOption,
  estimateJob,
  groupSpools,
  matchOption,
  priceFor,
  priceForOption,
  priceOf,
  spoolOptionLabel,
  stockColors,
  stockMaterials,
  suggestedGrams,
  totalVolume,
  volumesOfFiles,
} from '../../../src/client/lib/filament';

const spool = (overrides: Partial<Spool>): Spool => ({
  id: 1,
  name: 'Spule',
  material: 'PLA',
  color_name: 'Schwarz',
  color_hex: '#000000',
  manufacturer: null,
  remaining_g: 500,
  price_per_kg: 20,
  image_url: null,
  ...overrides,
});

const PLA = findMaterial('PLA')!;

describe('Material und Farbe aus dem Vorrat', () => {
  const stock = [
    spool({ id: 1, material: 'PETG-HF', color_name: 'Rot', color_hex: '#FF0000', price_per_kg: 25 }),
    spool({
      id: 2,
      material: 'PPA-CF',
      color_name: 'Carbon Schwarz',
      color_hex: '#222222',
      price_per_kg: 89.9,
    }),
    spool({ id: 3, material: 'PLA', color_name: 'Weiß', color_hex: '#FFFFFF' }),
    spool({ id: 4, material: 'PLA SILK', color_name: 'Gold', color_hex: null, price_per_kg: 30 }),
    spool({ id: 5, material: 'PLA', color_name: 'weiß', color_hex: '#FAFAFA' }),
    spool({ id: 6, material: null, color_name: 'Grau' }),
    spool({ id: 7, material: 'PPA-CF', color_name: null, price_per_kg: null }),
  ];

  it('nur vorrätige Materialien: Katalogreihenfolge, Varianten zum Grundmaterial, andere danach', () => {
    const options = stockMaterials(stock);
    expect(options.map((o) => o.value)).toEqual(['PLA', 'PETG', 'PPA-CF']);
    expect(options[2]?.info).toBeNull();
    expect(stockMaterials([])).toEqual([]);
    expect(CATALOG_OPTIONS.map((o) => o.value)).toContain('ASA');
  });

  it('ordnet gespeicherte Werte dem Button zu', () => {
    const options = stockMaterials(stock);
    expect(matchOption(options, 'pla+')?.value).toBe('PLA');
    expect(matchOption(options, 'ppa-cf')?.value).toBe('PPA-CF');
    expect(matchOption(options, 'ASA')).toBeNull(); // nicht im Vorrat
    expect(matchOption(options, '')).toBeNull();
  });

  it('Farben je Material, ohne Doppelte, alphabetisch', () => {
    const [pla, petg, ppa] = stockMaterials(stock);
    expect(stockColors(stock, pla!)).toEqual([
      { name: 'Gold', hex: null },
      { name: 'Weiß', hex: '#FFFFFF' },
    ]);
    expect(stockColors(stock, petg!).map((c) => c.name)).toEqual(['Rot']);
    expect(stockColors(stock, ppa!).map((c) => c.name)).toEqual(['Carbon Schwarz']);
    expect(stockColors(stock, null).map((c) => c.name)).toEqual([
      'Carbon Schwarz',
      'Gold',
      'Grau',
      'Rot',
      'Weiß',
    ]);
  });

  it('Preis und Dichte je Button', () => {
    const [pla, , ppa] = stockMaterials(stock);
    expect(priceForOption(pla!, stock)).toEqual({ eurPerKg: 20, source: 'inventory' }); // Median 20, 20, 30
    expect(priceForOption(ppa!, stock)).toEqual({ eurPerKg: 89.9, source: 'inventory' });
    expect(priceForOption(ppa!, [])).toBeNull();
    expect(densityForOption(pla!)).toBe(PLA.density);
    expect(densityForOption(ppa!)).toBe(DEFAULT_DENSITY);
  });
});

describe('priceFor', () => {
  it('Spule → Median des Inventars → typischer Preis', () => {
    const spools = [
      spool({ id: 1, price_per_kg: 18 }),
      spool({ id: 2, price_per_kg: 30 }),
      spool({ id: 3, price_per_kg: 24, material: 'PLA+' }),
      spool({ id: 4, price_per_kg: 99, material: 'PETG' }),
      spool({ id: 5, price_per_kg: null }),
    ];
    expect(priceFor(PLA, spools, spools[1] ?? null)).toEqual({ eurPerKg: 30, source: 'spool' });
    expect(priceFor(PLA, spools, null)).toEqual({ eurPerKg: 24, source: 'inventory' });
    expect(priceFor(PLA, spools, spools[4] ?? null)).toEqual({ eurPerKg: 24, source: 'inventory' });
    expect(priceFor(PLA, [], null)).toEqual({ eurPerKg: PLA.typicalEurPerKg, source: 'typical' });
  });

  it('priceOf: Spule zuerst, sonst ihr Material; außerhalb des Katalogs ohne Preis', () => {
    const plaSpools = [spool({ id: 1, price_per_kg: 18 }), spool({ id: 2, price_per_kg: 30 })];
    const ppa = spool({ id: 3, material: 'PPA-CF', price_per_kg: 89.9 });
    const ppaNoPrice = spool({ id: 4, material: 'PPA-CF', price_per_kg: null });
    const plaNoPrice = spool({ id: 5, price_per_kg: null });
    const spools = [...plaSpools, ppa, ppaNoPrice, plaNoPrice];
    expect(priceOf(spools, ppa, null)).toEqual({ eurPerKg: 89.9, source: 'spool' });
    expect(priceOf(spools, plaNoPrice, 'PETG')).toEqual({ eurPerKg: 24, source: 'inventory' });
    // Keine Übernahme des Wunschmaterials, wenn die Spule ein anderes hat
    expect(priceOf(spools, ppaNoPrice, 'PLA')).toBeNull();
    expect(priceOf(spools, null, 'PLA')).toEqual({ eurPerKg: 24, source: 'inventory' });
    expect(priceOf([], null, 'PPA-CF')).toBeNull();
  });
});

describe('Auswahlliste', () => {
  it('gruppiert nach Material, auch außerhalb des Katalogs; ohne Material ans Ende', () => {
    const groups = groupSpools([
      spool({ id: 5, material: null }),
      spool({ id: 1, material: 'PETG' }),
      spool({ id: 2, material: 'PLA' }),
      spool({ id: 3, material: 'PLA' }),
      spool({ id: 4, material: 'PPA-CF' }),
    ]);
    expect(groups.map((g) => [g.material, g.spools.map((s) => s.id)])).toEqual([
      ['PETG', [1]],
      ['PLA', [2, 3]],
      ['PPA-CF', [4]],
      ['Ohne Material', [5]],
    ]);
  });

  it('Beschriftung: Farbe (sonst Name), Hersteller, Rest', () => {
    expect(spoolOptionLabel(spool({ manufacturer: 'Prusament', remaining_g: 812 }))).toBe(
      'Schwarz · Prusament · 812 g',
    );
    expect(spoolOptionLabel(spool({ color_name: null, name: 'PPA-CF Spule', remaining_g: 40 }))).toBe(
      'PPA-CF Spule · 40 g',
    );
  });
});

describe('Schätzung', () => {
  it('Verbrauch und Kosten skalieren mit der Anzahl', () => {
    const one = estimateJob(10, 1, PLA.density, 20);
    const three = estimateJob(10, 3, PLA.density, 20);
    expect(three.grams.min).toBeCloseTo(one.grams.min * 3);
    expect(three.cost?.max).toBeCloseTo((one.cost?.max ?? 0) * 3);
    expect(suggestedGrams(one)).toBe(Math.round((one.grams.min + one.grams.max) / 2));
    expect(suggestedGrams(null)).toBeNull();
  });

  it('ohne Preis nur Gramm; unbekanntes Material mit Standarddichte', () => {
    const estimate = estimateJob(10, 1, densityOf('PPA-CF'), null);
    expect(estimate.cost).toBeNull();
    expect(estimate.grams.min).toBeCloseTo(10 * DEFAULT_DENSITY * 0.3);
    expect(densityOf('petg-hf')).toBe(findMaterial('PETG')?.density);
  });

  it('Volumen: nur bekannte Modelle, gelöschte nicht', () => {
    expect(totalVolume([null, 2, undefined, 3])).toBe(5);
    expect(totalVolume([null])).toBeNull();
    const base = {
      job_id: 1,
      filename: 'a',
      content_type: '',
      size: 1,
      created_at: '',
      url: '',
      size_mm: null,
    };
    expect(
      volumesOfFiles([
        { ...base, id: 1, kind: 'model', volume_cm3: 4, deleted_at: null },
        { ...base, id: 2, kind: 'model', volume_cm3: 9, deleted_at: '2027-01-01T00:00:00Z' },
        { ...base, id: 3, kind: 'image', volume_cm3: null, deleted_at: null },
      ]),
    ).toEqual([4]);
  });
});
