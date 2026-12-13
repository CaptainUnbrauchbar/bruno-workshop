import { describe, expect, it } from 'vitest';
// Zahlen, Datum und relative Zeit: test/unit/i18n-core.test.ts.
import {
  formatQuantity,
  formatSigned,
  normalizeSearch,
  parseNumber,
  toInputString,
  tokenizeSearch,
} from '../../../src/shared/inventory/format';

describe('parseNumber', () => {
  it('akzeptiert Komma und Punkt', () => {
    expect(parseNumber('1,75')).toBe(1.75);
    expect(parseNumber('1.75')).toBe(1.75);
    expect(parseNumber(' 42 ')).toBe(42);
    expect(parseNumber('-5')).toBe(-5);
    expect(parseNumber(',5')).toBe(0.5);
  });

  it('versteht Tausenderpunkte im deutschen Format', () => {
    expect(parseNumber('1.234,5')).toBe(1234.5);
  });

  it('liefert null bei ungültiger Eingabe', () => {
    expect(parseNumber('')).toBeNull();
    expect(parseNumber('abc')).toBeNull();
    expect(parseNumber('1,2,3')).toBeNull();
    expect(parseNumber('12mm')).toBeNull();
  });
});

describe('formatQuantity', () => {
  it('hängt die Einheit an', () => {
    expect(formatQuantity({ quantity: 180, unit: 'Stk' }, 'de')).toBe('180 Stk');
    expect(formatQuantity({ quantity: 930, unit: 'g' }, 'en')).toBe('930 g');
    expect(formatQuantity({ quantity: 1.5, unit: 'm' }, 'de')).toBe('1,5 m');
    expect(formatQuantity({ quantity: 1.5, unit: 'm' }, 'en')).toBe('1.5 m');
  });
});

describe('normalizeSearch / tokenizeSearch', () => {
  it('macht Kleinbuchstaben, × → x und fasst Leerzeichen zusammen', () => {
    expect(normalizeSearch('  Zylinderkopfschraube   M3×10 ')).toBe('zylinderkopfschraube m3x10');
  });

  it('wandelt Dezimalkomma zwischen Ziffern in Punkt', () => {
    expect(normalizeSearch('PLA 1,75 mm')).toBe('pla 1.75 mm');
    expect(normalizeSearch('Schrauben, Muttern')).toBe('schrauben, muttern');
  });

  it('zerlegt in Wörter', () => {
    expect(tokenizeSearch('M3  Messing')).toEqual(['m3', 'messing']);
    expect(tokenizeSearch('   ')).toEqual([]);
  });

  it('m3x10 trifft M3×10', () => {
    expect(normalizeSearch('Zylinderkopfschraube M3×10')).toContain(tokenizeSearch('m3x10')[0]);
  });
});

describe('toInputString', () => {
  it('ohne Tausendertrenner: Deutsch mit Dezimalkomma, Englisch mit Punkt', () => {
    expect(toInputString(1.75, 'de')).toBe('1,75');
    expect(toInputString(1.75, 'en')).toBe('1.75');
    expect(toInputString(1000, 'de')).toBe('1000');
  });

  it('liest parseNumber unverändert zurück', () => {
    for (const lang of ['de', 'en'] as const) {
      for (const n of [0, 1.75, 1000, 1234.5, 0.05]) expect(parseNumber(toInputString(n, lang))).toBe(n);
    }
  });
});

describe('formatSigned', () => {
  it('zeigt Vorzeichen mit typografischem Minus', () => {
    expect(formatSigned(10, 'de')).toBe('+10');
    expect(formatSigned(-5, 'de')).toBe('−5');
    expect(formatSigned(-0.5, 'de')).toBe('−0,5');
    expect(formatSigned(-0.5, 'en')).toBe('−0.5');
    expect(formatSigned(0, 'en')).toBe('0');
  });
});
