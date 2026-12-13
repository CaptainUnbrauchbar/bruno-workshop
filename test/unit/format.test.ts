import { describe, expect, it } from 'vitest';
import {
  formatDateTime,
  formatNumber,
  formatQuantity,
  formatRelative,
  formatSigned,
  normalizeSearch,
  parseNumber,
  toInputString,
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

describe('toInputString', () => {
  it('schreibt Dezimalkomma ohne Tausenderpunkte', () => {
    expect(toInputString(1.75)).toBe('1,75');
    expect(toInputString(1000)).toBe('1000');
  });

  it('liest parseNumber unverändert zurück', () => {
    for (const n of [0, 1.75, 1000, 1234.5, 0.05]) expect(parseNumber(toInputString(n))).toBe(n);
  });
});

describe('formatSigned', () => {
  it('zeigt Vorzeichen mit typografischem Minus', () => {
    expect(formatSigned(10)).toBe('+10');
    expect(formatSigned(-5)).toBe('−5');
    expect(formatSigned(-0.5)).toBe('−0,5');
    expect(formatSigned(0)).toBe('0');
  });
});

describe('formatDateTime', () => {
  it('formatiert ISO-Zeitstempel deutsch', () => {
    expect(formatDateTime('2026-12-11T14:03:00Z')).toMatch(/^11\.12\.2026, \d{2}:03$/);
  });

  it('gibt ungültige Werte unverändert zurück', () => {
    expect(formatDateTime('kein Datum')).toBe('kein Datum');
  });
});

describe('formatRelative', () => {
  const now = new Date('2026-12-12T12:00:00Z');
  it('kurze Abstände in Worten', () => {
    expect(formatRelative('2026-12-12T11:59:30Z', now)).toBe('gerade eben');
    expect(formatRelative('2026-12-12T11:55:00Z', now)).toBe('vor 5 Minuten');
    expect(formatRelative('2026-12-12T09:00:00Z', now)).toBe('vor 3 Stunden');
    expect(formatRelative('2026-12-11T12:00:00Z', now)).toBe('gestern');
  });

  it('ab 30 Tagen das Datum, Unsinn bleibt unverändert', () => {
    expect(formatRelative('2026-10-01T12:00:00Z', now)).toBe(formatDateTime('2026-10-01T12:00:00Z'));
    expect(formatRelative('kein Datum', now)).toBe('kein Datum');
  });
});
