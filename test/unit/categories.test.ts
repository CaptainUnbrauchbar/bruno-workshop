import { describe, expect, it } from 'vitest';
import { CATEGORY_TEMPLATES, defaultUnit, findTemplate } from '../../src/shared/categories';
import { AttributesSchema, CategoryTemplateSchema } from '../../src/shared/schemas';

describe('Kategorie-Vorlagen', () => {
  it('sind gültig laut Schema', () => {
    for (const template of CATEGORY_TEMPLATES) {
      expect(() => CategoryTemplateSchema.parse(template)).not.toThrow();
    }
  });

  it('haben eindeutige Namen und Feld-Keys', () => {
    const names = CATEGORY_TEMPLATES.map((t) => t.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    for (const template of CATEGORY_TEMPLATES) {
      const keys = template.fields.map((f) => f.key);
      expect(new Set(keys).size, template.name).toBe(keys.length);
    }
  });

  it('nutzen in `summary` nur Keys aus `fields`', () => {
    for (const template of CATEGORY_TEMPLATES) {
      const keys = new Set(template.fields.map((f) => f.key));
      for (const key of template.summary) expect(keys.has(key), `${template.name}: ${key}`).toBe(true);
    }
  });

  it('Filament-Vorlage hat Einheit g und die Gewichtsfelder', () => {
    const filament = findTemplate('filament');
    expect(filament?.item_type).toBe('filament');
    expect(filament?.unit).toBe('g');
    const keys = filament?.fields.map((f) => f.key) ?? [];
    expect(keys).toEqual(
      expect.arrayContaining(['nenngewicht_g', 'leergewicht_g', 'bruttogewicht_g', 'farbe_hex']),
    );
  });

  it('defaultUnit: Filament immer g, sonst Vorlage oder Stk', () => {
    expect(defaultUnit('filament', 'Schrauben')).toBe('g');
    expect(defaultUnit('part', 'Schrauben')).toBe('Stk');
    expect(defaultUnit('part', 'Eigene Kategorie')).toBe('Stk');
    expect(defaultUnit('part', 'Filament')).toBe('Stk');
  });
});

describe('AttributesSchema', () => {
  it('akzeptiert flache Werte mit gültigen Keys', () => {
    expect(AttributesSchema.safeParse({ gewinde: 'M3', laenge_mm: 10, rostfrei: true }).success).toBe(true);
  });

  it('lehnt ungültige Keys und verschachtelte Werte ab', () => {
    expect(AttributesSchema.safeParse({ 'Länge mm': 10 }).success).toBe(false);
    expect(AttributesSchema.safeParse({ '1abc': 1 }).success).toBe(false);
    expect(AttributesSchema.safeParse({ masse: { a: 1 } }).success).toBe(false);
    expect(AttributesSchema.safeParse({ wert: null }).success).toBe(false);
  });

  it('meldet ungültige Keys verständlich auf Deutsch', () => {
    const result = AttributesSchema.safeParse({ 'Länge mm': 10 });
    expect(result.error?.issues[0]?.message).toContain('Ungültiger Attribut-Schlüssel „Länge mm“');
  });
});
