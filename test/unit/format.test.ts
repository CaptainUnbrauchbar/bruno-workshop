import { describe, expect, it } from 'vitest';
import {
  daysUntil,
  formatBytes,
  formatDate,
  formatDateTime,
  formatRelative,
  formatShortDate,
  linkHost,
  parseDateOnly,
  tokenizeSearch,
} from '../../src/shared/format';

const NOW = new Date(2026, 11, 12, 15, 30); // 12.12.2026, 15:30 lokale Zeit

describe('formatBytes', () => {
  it('B, KB, MB', () => {
    expect(formatBytes(820, 'de')).toBe('820 B');
    expect(formatBytes(48 * 1024, 'de')).toBe('48 KB');
    expect(formatBytes(12.44 * 1024 * 1024, 'de')).toBe('12,4 MB');
    expect(formatBytes(12.44 * 1024 * 1024, 'en')).toBe('12.4 MB');
    expect(formatBytes(50 * 1024 * 1024, 'de')).toBe('50 MB');
  });
});

describe('Kalenderdaten', () => {
  it('parseDateOnly in lokaler Zeit', () => {
    expect(parseDateOnly('2026-12-20')?.getDate()).toBe(20);
    expect(parseDateOnly('20.12.2026')).toBeNull();
  });

  it('Datumsformat TT-MM-JJJJ', () => {
    expect(formatDate('2026-12-20')).toBe('20-12-2026');
    expect(formatDate('2027-01-05')).toBe('05-01-2027');
    expect(formatDate('kein Datum')).toBe('kein Datum');
    expect(formatShortDate('2026-12-20', 'de')).toBe('So., 20-12-2026');
    expect(formatShortDate('2026-12-20', 'en')).toBe('Sun, 20-12-2026');
    expect(formatDateTime(new Date(2026, 11, 11, 15, 3).toISOString())).toBe('11-12-2026, 15:03');
  });

  it('daysUntil', () => {
    expect(daysUntil('2026-12-12', NOW)).toBe(0);
    expect(daysUntil('2026-12-17', NOW)).toBe(5);
    expect(daysUntil('2026-12-10', NOW)).toBe(-2);
  });
});

describe('formatRelative', () => {
  it('Minuten, Stunden, Tage', () => {
    const now = new Date('2026-12-12T14:30:00Z');
    expect(formatRelative('2026-12-12T14:29:50Z', 'de', now)).toBe('gerade eben');
    expect(formatRelative('2026-12-12T14:20:00Z', 'de', now)).toBe('vor 10 Minuten');
    expect(formatRelative('2026-12-12T11:30:00Z', 'de', now)).toBe('vor 3 Stunden');
    expect(formatRelative('2026-12-11T14:30:00Z', 'de', now)).toBe('gestern');
    expect(formatRelative('2026-12-12T14:20:00Z', 'en', now)).toBe('10 minutes ago');
  });
});

describe('Text', () => {
  it('linkHost', () => {
    expect(linkHost('https://www.printables.com/model/1')).toBe('printables.com');
    expect(linkHost('http://makerworld.com:8080/x')).toBe('makerworld.com');
  });

  it('tokenizeSearch', () => {
    expect(tokenizeSearch('  Halter   LEA ')).toEqual(['halter', 'lea']);
    expect(tokenizeSearch('')).toEqual([]);
  });
});
