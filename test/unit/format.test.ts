import { describe, expect, it } from 'vitest';
import {
  formatNumber,
  formatQuantity,
  normalizeSearch,
  parseNumber,
  tokenizeSearch,
} from '../../src/shared/format';

describe('formatNumber', () => {
  it('nutzt das deutsche Format mit höchstens 2 Nachkommastellen', () => {
    expect(formatNumber(1.75)).toBe('1,75');
    expect(formatNumber(1234.5)).toBe('1.234,5');
    expect(formatNumber(0.333333)).toBe('0,33');
    expect(formatNumber(180)).toBe('180');
  });
});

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
    expect(formatQuantity({ quantity: 180, unit: 'Stk' })).toBe('180 Stk');
    expect(formatQuantity({ quantity: 930, unit: 'g' })).toBe('930 g');
    expect(formatQuantity({ quantity: 1.5, unit: 'm' })).toBe('1,5 m');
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
