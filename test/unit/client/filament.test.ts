import { describe, expect, it } from 'vitest';
import { DEFAULT_DENSITY, densityOf, findMaterial } from '../../../src/shared/filaments';
import type { Spool } from '../../../src/shared/schemas';
import {
  CATALOG_OPTIONS,
  densityForOption,
  estimateJob,
  groupSpools,
  isVariant,
  matchOption,
  materialLabel,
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
import { de } from '../../../src/client/i18n/de';
import { en } from '../../../src/client/i18n/en';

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

describe('material and colour from the stock', () => {
  const PETG = findMaterial('PETG')!;
  const stock = [
    spool({ id: 1, material: 'PETG', color_name: 'Schwarz', color_hex: '#111111', price_per_kg: 22 }),
    spool({ id: 2, material: 'PETG Matte', color_name: 'Rot', color_hex: '#FF0000', price_per_kg: 28 }),
    spool({
      id: 3,
      material: 'PEEK',
      color_name: 'Carbon Schwarz',
      color_hex: '#222222',
      price_per_kg: 89.9,
    }),
    spool({ id: 4, material: 'PLA', color_name: 'Weiß', color_hex: '#FFFFFF', price_per_kg: 20 }),
    spool({ id: 5, material: 'pla', color_name: 'weiß', color_hex: '#FAFAFA', price_per_kg: 24 }),
    spool({ id: 6, material: 'PLA Matte', color_name: 'Gold', color_hex: null, price_per_kg: null }),
    spool({ id: 7, material: null, color_name: 'Grau' }),
    spool({ id: 8, material: 'PEEK', color_name: null, price_per_kg: null }),
    spool({ id: 9, material: 'TPU', color_name: 'Schwarz', color_hex: '#000000' }),
  ];
  const byValue = (value: string) => stockMaterials(stock).find((o) => o.value === value)!;

  it('one button per material value: catalogue order, base material before variants, others after', () => {
    const options = stockMaterials(stock);
    expect(options.map((o) => o.value)).toEqual(['PLA', 'PLA Matte', 'PETG', 'PETG Matte', 'TPU', 'PEEK']);
    expect(options.map((o) => materialLabel(o, de.materials))).toContain('TPU (flexibel)');
    expect(options.map((o) => materialLabel(o, en.materials))).toContain('TPU (flexible)');
    expect(materialLabel(byValue('PETG Matte'), de.materials)).toBe('PETG Matte');
    expect(byValue('PETG Matte').info).toBe(PETG);
    expect(byValue('PEEK').info).toBeNull();
    expect(options.filter(isVariant).map((o) => o.value)).toEqual(['PLA Matte', 'PETG Matte']);
    expect(stockMaterials([])).toEqual([]);
    expect(CATALOG_OPTIONS.map((o) => o.value)).toContain('ASA');
  });

  it('standalone materials such as ASA-CF, PC-ABS and PCTG are catalogue entries of their own, not variants', () => {
    const options = stockMaterials([
      spool({ id: 1, material: 'ASA-CF' }),
      spool({ id: 2, material: 'PC ABS' }),
      spool({ id: 3, material: 'PCTG' }),
      spool({ id: 4, material: 'PAHT-CF' }),
      spool({ id: 5, material: 'PC' }),
      spool({ id: 6, material: 'ASA' }),
    ]);
    expect(options.map((o) => [o.value, o.info?.key, isVariant(o)])).toEqual([
      ['PCTG', 'PCTG', false],
      ['ASA', 'ASA', false],
      ['ASA-CF', 'ASA-CF', false],
      ['PC', 'PC', false],
      ['PC-ABS', 'PC-ABS', false], // "PC ABS" from the inventory = catalogue name
      ['PAHT-CF', 'PA-CF', false], // alias: own spelling, description of PA-CF
    ]);
    expect(CATALOG_OPTIONS.every((o) => o.info?.basic)).toBe(true);
    expect(CATALOG_OPTIONS.map((o) => o.value)).not.toContain('PPA-CF');
  });

  it('assigns stored values to exactly the matching button', () => {
    const options = stockMaterials(stock);
    expect(matchOption(options, 'petg matte')?.value).toBe('PETG Matte');
    expect(matchOption(options, 'PETG')?.value).toBe('PETG');
    expect(matchOption(options, 'tpu')?.value).toBe('TPU');
    expect(matchOption(options, 'pla+')).toBeNull(); // no spool of its own → "Anderes"
    expect(matchOption(options, 'ASA')).toBeNull(); // not in stock
    expect(matchOption(options, '')).toBeNull();
  });

  it('colours of exactly the chosen material, no duplicates, alphabetical', () => {
    expect(stockColors(stock, byValue('PLA'))).toEqual([{ name: 'Weiß', hex: '#FFFFFF' }]);
    expect(stockColors(stock, byValue('PLA Matte'))).toEqual([{ name: 'Gold', hex: null }]);
    expect(stockColors(stock, byValue('PETG')).map((c) => c.name)).toEqual(['Schwarz']);
    expect(stockColors(stock, byValue('PETG Matte')).map((c) => c.name)).toEqual(['Rot']);
    expect(stockColors(stock, byValue('PEEK')).map((c) => c.name)).toEqual(['Carbon Schwarz']);
    expect(stockColors(stock, null).map((c) => c.name)).toEqual([
      'Carbon Schwarz',
      'Gold',
      'Grau',
      'Rot',
      'Schwarz',
      'Weiß',
    ]);
  });

  it('price: own spools, otherwise base material in the inventory, otherwise typical; density from the base material', () => {
    expect(priceForOption(byValue('PLA'), stock)).toEqual({ eurPerKg: 22, source: 'inventory' }); // 20, 24
    expect(priceForOption(byValue('PETG Matte'), stock)).toEqual({ eurPerKg: 28, source: 'inventory' });
    // PLA Matte without a price of its own: median of all PLA spools
    expect(priceForOption(byValue('PLA Matte'), stock)).toEqual({ eurPerKg: 22, source: 'inventory' });
    expect(priceForOption(byValue('TPU'), [])?.source).toBe('typical');
    expect(priceForOption(byValue('PEEK'), stock)).toEqual({ eurPerKg: 89.9, source: 'inventory' });
    expect(priceForOption(byValue('PEEK'), [])).toBeNull();
    expect(densityForOption(byValue('PETG Matte'))).toBe(PETG.density);
    expect(densityForOption(byValue('PLA'))).toBe(PLA.density);
    expect(densityForOption(byValue('PEEK'))).toBe(DEFAULT_DENSITY);
  });
});

describe('priceFor', () => {
  it('spool → median of the inventory → typical price', () => {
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

  it('priceOf: spool first, otherwise its material; outside the catalogue no price', () => {
    const plaSpools = [spool({ id: 1, price_per_kg: 18 }), spool({ id: 2, price_per_kg: 30 })];
    const peek = spool({ id: 3, material: 'PEEK', price_per_kg: 89.9 });
    const peekNoPrice = spool({ id: 4, material: 'PEEK', price_per_kg: null });
    const plaNoPrice = spool({ id: 5, price_per_kg: null });
    const spools = [...plaSpools, peek, peekNoPrice, plaNoPrice];
    expect(priceOf(spools, peek, null)).toEqual({ eurPerKg: 89.9, source: 'spool' });
    expect(priceOf(spools, plaNoPrice, 'PETG')).toEqual({ eurPerKg: 24, source: 'inventory' });
    // The wished-for material is not taken over if the spool has a different one
    expect(priceOf(spools, peekNoPrice, 'PLA')).toBeNull();
    expect(priceOf(spools, null, 'PLA')).toEqual({ eurPerKg: 24, source: 'inventory' });
    expect(priceOf([], null, 'PEEK')).toBeNull();
  });
});

describe('picker list', () => {
  it('groups by material, also outside the catalogue; without material at the end', () => {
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
      [null, [5]],
    ]);
  });

  it('label: colour (otherwise name), manufacturer, rest', () => {
    expect(spoolOptionLabel(spool({ manufacturer: 'Prusament', remaining_g: 812 }))).toBe(
      'Schwarz · Prusament · 812 g',
    );
    expect(spoolOptionLabel(spool({ color_name: null, name: 'PPA-CF Spule', remaining_g: 40 }))).toBe(
      'PPA-CF Spule · 40 g',
    );
  });
});

describe('estimate', () => {
  it('consumption and cost scale with the quantity', () => {
    const one = estimateJob(10, 1, PLA.density, 20);
    const three = estimateJob(10, 3, PLA.density, 20);
    expect(three.grams.min).toBeCloseTo(one.grams.min * 3);
    expect(three.cost?.max).toBeCloseTo((one.cost?.max ?? 0) * 3);
    expect(suggestedGrams(one)).toBe(Math.round((one.grams.min + one.grams.max) / 2));
    expect(suggestedGrams(null)).toBeNull();
  });

  it('without a price only grams; unknown material with default density', () => {
    const estimate = estimateJob(10, 1, densityOf('PEEK'), null);
    expect(estimate.cost).toBeNull();
    expect(estimate.grams.min).toBeCloseTo(10 * DEFAULT_DENSITY * 0.3);
    expect(densityOf('petg-hf')).toBe(findMaterial('PETG')?.density);
  });

  it('volume: only known models, not deleted ones', () => {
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
