// iOS zooms into a focused text field whose text is below 16 px. Every field of the client therefore uses the
// shared `.input` (16 px, index.css) and goes smaller only with a mouse (`pointer-fine:`).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const CLIENT = 'src/client';
// Inputs without a text to type (and without a text size that matters).
const NO_TEXT = new Set([
  'checkbox',
  'radio',
  'range',
  'file',
  'color',
  'hidden',
  'button',
  'submit',
  'reset',
]);
const SIZES: Record<string, number> = { 'text-xs': 12, 'text-sm': 14, 'text-base': 16 };

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.tsx') ? [path] : [];
  });
}

/** The opening tag from `start` to its closing `>` (not one inside braces or quotes). */
function tagAt(source: string, start: number): string {
  let depth = 0;
  let quote = '';
  for (let i = start + 1; i < source.length; i++) {
    const c = source[i];
    if (quote) {
      if (c === quote) quote = '';
    } else if (depth === 0 && c === '"') quote = c;
    else if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0) return source.slice(start, i + 1);
  }
  return source.slice(start);
}

/** Every class named in a literal of the tag's className (a string or the strings inside `cn(…)`). */
function classesOf(tag: string): string[] {
  const at = tag.search(/\sclassName=/);
  if (at < 0) return [];
  const rest = tag.slice(tag.indexOf('=', at) + 1);
  let value = rest.startsWith('"') ? rest.slice(0, rest.indexOf('"', 1) + 1) : rest;
  for (let i = 0, depth = 0; !rest.startsWith('"') && i < rest.length; i++) {
    if (rest[i] === '{') depth++;
    else if (rest[i] === '}' && --depth === 0) {
      value = rest.slice(0, i + 1);
      break;
    }
  }
  const literals = value.match(/'[^']*'|"[^"]*"|`[^`]*`/g) ?? [];
  return literals.flatMap((literal) => literal.slice(1, -1).split(/\s+/)).filter(Boolean);
}

/** The text size of a class in px, when it sets one below 16 px without the mouse-only variant. */
function smallOnTouch(cls: string): number | null {
  const parts = cls.split(':');
  const utility = parts.at(-1) ?? '';
  if (parts.slice(0, -1).includes('pointer-fine')) return null;
  const arbitrary = /^text-\[(\d*\.?\d+)(px|rem)\]$/.exec(utility);
  const px = arbitrary
    ? Number(arbitrary[1]) * (arbitrary[2] === 'rem' ? 16 : 1)
    : (SIZES[utility] ?? Number.POSITIVE_INFINITY);
  return px < 16 ? px : null;
}

const fields = sourceFiles(CLIENT).flatMap((file) => {
  const source = readFileSync(file, 'utf8');
  return [...source.matchAll(/<(input|select|textarea|UnitInput)\b/g)].map((match) => {
    const tag = tagAt(source, match.index);
    const line = source.slice(0, match.index).split('\n').length;
    return { where: `${file}:${line}`, element: match[1], tag };
  });
});

const textFields = fields.filter(({ tag }) => !NO_TEXT.has(/\stype="([\w-]+)"/.exec(tag)?.[1] ?? 'text'));

describe('16 px text in every field', () => {
  it('finds the fields of the client', () => {
    expect(textFields.length).toBeGreaterThan(40);
  });

  it('gives `.input` 16 px', () => {
    const css = readFileSync(join(CLIENT, 'index.css'), 'utf8');
    expect(/\.input \{\s*@apply [^;]*\btext-base\b/.exec(css)).not.toBeNull();
  });

  it('styles every field with `.input`', () => {
    // UnitInput adds `.input` itself (components/FormField.tsx).
    const plain = textFields.filter(
      ({ element, tag }) => element !== 'UnitInput' && !classesOf(tag).includes('input'),
    );
    expect(plain.map(({ where }) => where)).toEqual([]);
  });

  it('makes no field smaller than 16 px on a touch screen', () => {
    const small = textFields.flatMap(({ where, tag }) =>
      classesOf(tag)
        .filter((cls) => smallOnTouch(cls) !== null)
        .map((cls) => `${where} ${cls}`),
    );
    expect(small).toEqual([]);
  });

  it('recognises small sizes and the mouse-only variant', () => {
    expect(smallOnTouch('text-sm')).toBe(14);
    expect(smallOnTouch('sm:text-xs')).toBe(12);
    expect(smallOnTouch('text-[13px]')).toBe(13);
    expect(smallOnTouch('text-[0.8rem]')).toBeCloseTo(12.8);
    expect(smallOnTouch('pointer-fine:text-sm')).toBeNull();
    expect(smallOnTouch('text-base')).toBeNull();
    expect(smallOnTouch('text-xl')).toBeNull();
    expect(smallOnTouch('text-center')).toBeNull();
  });
});
