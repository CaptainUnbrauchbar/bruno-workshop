import { describe, expect, it } from 'vitest';
import {
  canonicalRange,
  displayRange,
  formatRange,
  joinRangeInput,
  normalizeRangeAttributes,
  parseRange,
  parseRangeInput,
  splitRangeInput,
  upgradeAttributes,
  upgradeFieldDef,
} from '../../../src/shared/inventory/range';

describe('parseRange', () => {
  it.each([
    [240, 240, 240],
    ['240', 240, 240],
    ['230-250', 230, 250],
    ['230 - 250', 230, 250],
    ['230–250', 230, 250],
    ['230 – 250', 230, 250],
    ['230—250', 230, 250],
    ['230−250', 230, 250],
    ['230 to 250', 230, 250],
    ['230 TO 250', 230, 250],
    ['230 bis 250', 230, 250],
    ['230-250 °C', 230, 250],
    ['230 °C – 250 °C', 230, 250],
    ['240°C', 240, 240],
    ['240 ℃', 240, 240],
    ['240 C', 240, 240],
    ['  240  ', 240, 240],
    ['52,5', 52.5, 52.5],
    ['52,5 - 60,5', 52.5, 60.5],
    ['52.55', 52.6, 52.6],
    ['0', 0, 0],
  ])('reads %j as %j to %j', (input, min, max) => {
    expect(parseRange(input)).toEqual({ min, max });
  });

  it('swaps a reversed pair (the intent is obvious)', () => {
    expect(parseRange('250-230')).toEqual({ min: 230, max: 250 });
  });

  it('strips the unit of the field, case-insensitively', () => {
    expect(parseRange('230 K – 250 k', 'K')).toEqual({ min: 230, max: 250 });
    expect(parseRange('230 °C', '°C')).toEqual({ min: 230, max: 230 });
  });

  it.each([
    '',
    '   ',
    'abc',
    '230-',
    '-250',
    '-5',
    '230-250-270',
    '230 to',
    '230 250',
    '1e3',
    '20000',
    '230..5',
    '23 0',
  ])('rejects %j', (input) => {
    expect(parseRange(input)).toBeNull();
  });

  it('rejects numbers that are not usable', () => {
    expect(parseRange(-1)).toBeNull();
    expect(parseRange(Number.NaN)).toBeNull();
    expect(parseRange(Number.POSITIVE_INFINITY)).toBeNull();
    expect(parseRange(1e21)).toBeNull();
  });
});

describe('formatRange and canonicalRange', () => {
  it('writes min–max with an en dash, or one value when both are equal', () => {
    expect(formatRange({ min: 230, max: 250 })).toBe('230–250');
    expect(formatRange({ min: 240, max: 240 })).toBe('240');
    expect(formatRange({ min: 52.5, max: 60 })).toBe('52.5–60');
  });

  it('is stable: the canonical form parses back to itself', () => {
    for (const text of ['230–250', '240', '52.5–60', '0–1.5']) {
      expect(canonicalRange(text)).toBe(text);
    }
    expect(canonicalRange('250 - 230 °C')).toBe('230–250');
    expect(canonicalRange(240)).toBe('240');
    expect(canonicalRange('x')).toBeNull();
  });
});

describe('displayRange', () => {
  it('shows the unit after the range', () => {
    expect(displayRange('230–250', '°C')).toBe('230–250 °C');
    expect(displayRange('240', '°C')).toBe('240 °C');
    expect(displayRange('230–250')).toBe('230–250');
    expect(displayRange(240, '°C')).toBe('240 °C');
  });

  it('uses the number format it is given', () => {
    const comma = (n: number) => String(n).replace('.', ',');
    expect(displayRange('52.5–60', '°C', comma)).toBe('52,5–60 °C');
  });

  it('gives back what is not a range', () => {
    expect(displayRange('PETG', '°C')).toBe('PETG');
  });
});

describe('the two inputs of the form', () => {
  it('splits and joins', () => {
    expect(splitRangeInput('230–250')).toEqual(['230', '250']);
    expect(splitRangeInput('240')).toEqual(['240', '']);
    expect(splitRangeInput('')).toEqual(['', '']);
    expect(splitRangeInput('–250')).toEqual(['', '250']);
    expect(joinRangeInput('230', '250')).toBe('230–250');
    expect(joinRangeInput('230', '')).toBe('230');
    expect(joinRangeInput('', '')).toBe('');
    expect(joinRangeInput('', '250')).toBe('–250');
  });

  it('an empty “to” (or an empty “from”) is a single value, both empty is nothing', () => {
    expect(parseRangeInput('240')).toEqual({ min: 240, max: 240 });
    expect(parseRangeInput('–250')).toEqual({ min: 250, max: 250 });
    expect(parseRangeInput('230–250')).toEqual({ min: 230, max: 250 });
    expect(parseRangeInput('')).toBeUndefined();
    expect(parseRangeInput('abc–250')).toBeNull();
  });
});

describe('legacy temperatures', () => {
  it('upgrades the two number fields to ranges and keeps everything else', () => {
    expect(upgradeFieldDef({ key: 'temp_duese', label: 'N', kind: 'number', unit: '°C' })).toEqual({
      key: 'temp_duese',
      label: 'N',
      kind: 'range',
      unit: '°C',
    });
    const other = { key: 'durchmesser_mm', label: 'D', kind: 'number' as const, unit: 'mm' };
    expect(upgradeFieldDef(other)).toBe(other);
    const already = { key: 'temp_bett', label: 'B', kind: 'range' as const };
    expect(upgradeFieldDef(already)).toBe(already);
  });

  it('turns numeric temperatures into text and leaves the rest', () => {
    expect(
      upgradeAttributes({ temp_duese: 240, temp_bett: 52.5, material: 'PLA', durchmesser_mm: 1.75 }),
    ).toEqual({
      temp_duese: '240',
      temp_bett: '52.5',
      material: 'PLA',
      durchmesser_mm: 1.75,
    });
    const done = { temp_duese: '230–250' };
    expect(upgradeAttributes(done)).toBe(done);
  });
});

describe('normalizeRangeAttributes', () => {
  const fields = [
    { key: 'temp', label: 'Temperature', kind: 'range' as const, unit: '°C' },
    { key: 'laenge_mm', label: 'Length', kind: 'number' as const },
  ];

  it('writes the canonical form and leaves other values alone', () => {
    const result = normalizeRangeAttributes(fields, { temp: '250 to 230', laenge_mm: 5, extra: 'x' });
    expect(result.invalid).toEqual([]);
    expect(result.attributes).toEqual({ temp: '230–250', laenge_mm: 5, extra: 'x' });
  });

  it('reports invalid values and skips missing or empty ones', () => {
    expect(normalizeRangeAttributes(fields, { temp: 'hot' }).invalid.map((f) => f.key)).toEqual(['temp']);
    expect(normalizeRangeAttributes(fields, { temp: true }).invalid).toHaveLength(1);
    expect(normalizeRangeAttributes(fields, {}).invalid).toEqual([]);
    expect(normalizeRangeAttributes(fields, { temp: '' }).invalid).toEqual([]);
  });

  it('returns the same object when nothing changes', () => {
    const attributes = { temp: '230–250' };
    expect(normalizeRangeAttributes(fields, attributes).attributes).toBe(attributes);
  });
});
