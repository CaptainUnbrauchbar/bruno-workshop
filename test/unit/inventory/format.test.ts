import { describe, expect, it } from 'vitest';
// Numbers, date and relative time: test/unit/i18n-core.test.ts.
import {
  formatQuantity,
  formatSigned,
  normalizeSearch,
  parseNumber,
  toInputString,
  tokenizeSearch,
} from '../../../src/shared/inventory/format';

describe('parseNumber', () => {
  it('accepts comma and point', () => {
    expect(parseNumber('1,75')).toBe(1.75);
    expect(parseNumber('1.75')).toBe(1.75);
    expect(parseNumber(' 42 ')).toBe(42);
    expect(parseNumber('-5')).toBe(-5);
    expect(parseNumber(',5')).toBe(0.5);
  });

  it('understands thousands points in the German format', () => {
    expect(parseNumber('1.234,5')).toBe(1234.5);
  });

  it('returns null for invalid input', () => {
    expect(parseNumber('')).toBeNull();
    expect(parseNumber('abc')).toBeNull();
    expect(parseNumber('1,2,3')).toBeNull();
    expect(parseNumber('12mm')).toBeNull();
  });
});

describe('formatQuantity', () => {
  it('appends the unit', () => {
    expect(formatQuantity({ quantity: 180, unit: 'Stk' }, 'de')).toBe('180 Stk');
    expect(formatQuantity({ quantity: 930, unit: 'g' }, 'en')).toBe('930 g');
    expect(formatQuantity({ quantity: 1.5, unit: 'm' }, 'de')).toBe('1,5 m');
    expect(formatQuantity({ quantity: 1.5, unit: 'm' }, 'en')).toBe('1.5 m');
  });
});

describe('normalizeSearch / tokenizeSearch', () => {
  it('lowercases, × → x and collapses whitespace', () => {
    expect(normalizeSearch('  Zylinderkopfschraube   M3×10 ')).toBe('zylinderkopfschraube m3x10');
  });

  it('turns a decimal comma between digits into a point', () => {
    expect(normalizeSearch('PLA 1,75 mm')).toBe('pla 1.75 mm');
    expect(normalizeSearch('Schrauben, Muttern')).toBe('schrauben, muttern');
  });

  it('splits into words', () => {
    expect(tokenizeSearch('M3  Messing')).toEqual(['m3', 'messing']);
    expect(tokenizeSearch('   ')).toEqual([]);
  });

  it('m3x10 matches M3×10', () => {
    expect(normalizeSearch('Zylinderkopfschraube M3×10')).toContain(tokenizeSearch('m3x10')[0]);
  });
});

describe('toInputString', () => {
  it('without thousands separator: German with decimal comma, English with point', () => {
    expect(toInputString(1.75, 'de')).toBe('1,75');
    expect(toInputString(1.75, 'en')).toBe('1.75');
    expect(toInputString(1000, 'de')).toBe('1000');
  });

  it('parseNumber reads it back unchanged', () => {
    for (const lang of ['de', 'en'] as const) {
      for (const n of [0, 1.75, 1000, 1234.5, 0.05]) expect(parseNumber(toInputString(n, lang))).toBe(n);
    }
  });
});

describe('formatSigned', () => {
  it('shows the sign with a typographic minus', () => {
    expect(formatSigned(10, 'de')).toBe('+10');
    expect(formatSigned(-5, 'de')).toBe('−5');
    expect(formatSigned(-0.5, 'de')).toBe('−0,5');
    expect(formatSigned(-0.5, 'en')).toBe('−0.5');
    expect(formatSigned(0, 'en')).toBe('0');
  });
});
