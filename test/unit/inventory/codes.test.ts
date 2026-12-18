import { describe, expect, it } from 'vitest';
import {
  codePrefix,
  formatCode,
  isCodeOf,
  normalizeCode,
  parseCode,
} from '../../../src/shared/inventory/codes';

describe('inventory codes', () => {
  it('letters per kind: parts and tools T, filament F, locations O', () => {
    expect(codePrefix('part')).toBe('T');
    expect(codePrefix('tool')).toBe('T');
    expect(codePrefix('filament')).toBe('F');
    expect(codePrefix('location')).toBe('O');
  });

  it('three digits at least, a fourth after 999', () => {
    expect(formatCode('T', 7)).toBe('T007');
    expect(formatCode('F', 999)).toBe('F999');
    expect(formatCode('O', 1000)).toBe('O1000');
  });

  it('typed codes: any case, with or without leading zeros', () => {
    expect(parseCode('t42')).toEqual({ prefix: 'T', number: 42 });
    expect(normalizeCode('T042')).toBe('T042');
    expect(normalizeCode(' f7 ')).toBe('F007');
    expect(normalizeCode('o0013')).toBe('O013');
    expect(normalizeCode('T1234')).toBe('T1234');
    for (const text of ['42', 'T', 'T0', 'X12', 'T12a', 'TT12', '#T12', '']) {
      expect(normalizeCode(text), text).toBeNull();
    }
  });

  it('stored codes of a kind: only the canonical form with the right letter', () => {
    expect(isCodeOf('T042', 'part')).toBe(true);
    expect(isCodeOf('T042', 'tool')).toBe(true);
    expect(isCodeOf('T042', 'filament')).toBe(false);
    expect(isCodeOf('F1000', 'filament')).toBe(true);
    expect(isCodeOf('O013', 'location')).toBe(true);
    for (const code of ['T42', 't042', 'T0042', 'T000', 'O13'])
      expect(isCodeOf(code, 'part'), code).toBe(false);
  });
});
