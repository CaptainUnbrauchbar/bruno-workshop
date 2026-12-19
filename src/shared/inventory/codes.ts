// Inventory codes: the short number people read, search and print (the owner's decision of 2026-12-19).
// `T001` parts and tools, `F001` filament, `O001` locations; after 999 a fourth digit follows (`T1000`). The
// database hands them out (migration 0014: counters that only grow, triggers on insert); the internal id stays the
// key of URLs and QR codes.

import type { ItemType } from './schemas';

export type CodePrefix = 'T' | 'F' | 'O';
export const CODE_PREFIXES: readonly CodePrefix[] = ['T', 'F', 'O'];

/** The letter of an item kind or of a location. */
export function codePrefix(kind: ItemType | 'location'): CodePrefix {
  return kind === 'location' ? 'O' : kind === 'filament' ? 'F' : 'T';
}

/** `T` + 42 → `T042`. */
export function formatCode(prefix: CodePrefix, n: number): string {
  return `${prefix}${String(n).padStart(3, '0')}`;
}

/** The stored form exactly: a letter and at least three digits. */
const STORED = /^([TFO])(\d{3,})$/;
/** What a person types: any case, with or without leading zeros (`t42`, `T042`, `o7`). */
const TYPED = /^([TFOtfo])0*(\d{1,12})$/;

export interface ParsedCode {
  prefix: CodePrefix;
  number: number;
}

/** A code as typed, or `null` when the text is none. */
export function parseCode(text: string): ParsedCode | null {
  const match = TYPED.exec(text.trim());
  if (!match) return null;
  const number = Number(match[2]);
  if (!Number.isSafeInteger(number) || number <= 0) return null;
  return { prefix: (match[1] ?? '').toUpperCase() as CodePrefix, number };
}

/** The canonical form of a typed code (`t42` → `T042`), or `null`. */
export function normalizeCode(text: string): string | null {
  const parsed = parseCode(text);
  return parsed ? formatCode(parsed.prefix, parsed.number) : null;
}

/** Whether `code` is a stored code of this kind (an import keeps only such codes). */
export function isCodeOf(code: string, kind: ItemType | 'location'): boolean {
  const match = STORED.exec(code);
  return (
    match !== null &&
    match[1] === codePrefix(kind) &&
    Number(match[2]) > 0 &&
    formatCode(codePrefix(kind), Number(match[2])) === code
  );
}

/** The number of a stored code (`T042` → 42). */
export function codeNumber(code: string): number {
  return Number(code.slice(1));
}
