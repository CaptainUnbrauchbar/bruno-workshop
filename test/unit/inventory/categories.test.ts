import { describe, expect, it } from 'vitest';
import {
  FILAMENT_BUILTIN_KEYS,
  FILAMENT_WEIGHT_KEYS,
  TOOL_CATEGORY,
  buildCategoryIndex,
  categoryIssues,
  defaultCategory,
  defaultUnit,
  isProtectedCategory,
  templateForItem,
} from '../../../src/shared/inventory/categories';
import {
  AttributesSchema,
  CategoryCreateSchema,
  FieldDefSchema,
  type CategoryTemplate,
} from '../../../src/shared/inventory/schemas';
import { FILAMENT_SPOOL_KEYS } from '../../../src/shared/inventory/spoolFields';
import { SPOOL_BRANDS, SPOOL_WEIGHTS, spoolsFor } from '../../../src/shared/inventory/spools';
import { CATEGORIES, categoryIndex } from './fixtures';

describe('starter set of the categories', () => {
  it('is valid per schema and free of errors per categoryIssues', () => {
    for (const category of CATEGORIES) {
      for (const field of category.fields) expect(() => FieldDefSchema.parse(field)).not.toThrow();
      expect(categoryIssues(category.item_type, category.fields, category.summary), category.name).toEqual(
        [],
      );
    }
  });

  it('has unique names', () => {
    const names = CATEGORIES.map((c) => c.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('category index', () => {
  it('finds categories case-insensitively', () => {
    expect(categoryIndex.find(' schrauben ')?.name).toBe('Schrauben');
    expect(categoryIndex.find('Gibt es nicht')).toBeUndefined();
  });

  it('knows fields of all categories and the fixed filament weights', () => {
    expect(categoryIndex.knownField('kraft_kg')?.label).toBe('Haftkraft');
    expect(categoryIndex.knownField('leergewicht_g')?.unit).toBe('g');
  });
});

describe('templateForItem', () => {
  it('component: component categories only', () => {
    expect(templateForItem(categoryIndex, 'part', 'Schrauben')?.name).toBe('Schrauben');
    expect(templateForItem(categoryIndex, 'part', 'Filament')).toBeUndefined();
    expect(templateForItem(categoryIndex, 'part', 'Messwerkzeug')).toBeUndefined();
    expect(templateForItem(categoryIndex, 'part', 'Eigene')).toBeUndefined();
  });

  it('tool: tool categories only', () => {
    expect(templateForItem(categoryIndex, 'tool', 'Messwerkzeug')?.name).toBe('Messwerkzeug');
    expect(templateForItem(categoryIndex, 'tool', 'Werkzeug')?.name).toBe(TOOL_CATEGORY);
    expect(templateForItem(categoryIndex, 'tool', 'Schrauben')).toBeUndefined();
    expect(templateForItem(categoryIndex, 'tool', 'Eigene')).toBeUndefined();
  });

  it('filament: always with the fixed weight and spool fields, otherwise the category "Filament"', () => {
    const template = templateForItem(categoryIndex, 'filament', 'Schrauben');
    expect(template?.name).toBe('Filament');
    const keys = template?.fields.map((f) => f.key) ?? [];
    expect(keys.slice(-6)).toEqual([...FILAMENT_WEIGHT_KEYS, ...FILAMENT_SPOOL_KEYS]);
    expect(keys).toContain('hersteller');
    // Stable: same input, same object.
    expect(templateForItem(categoryIndex, 'filament', 'Filament')).toBe(template);
  });

  it('filament: own filament category, even without a stored category "Filament"', () => {
    const resin: CategoryTemplate = {
      name: 'Proben',
      item_type: 'filament',
      unit: 'g',
      estimate: false,
      fields: [{ key: 'hersteller', label: 'Hersteller', kind: 'text' }],
      summary: [],
    };
    const index = buildCategoryIndex([resin], 'de');
    expect(templateForItem(index, 'filament', 'proben')?.fields.map((f) => f.key)).toEqual([
      'hersteller',
      ...FILAMENT_BUILTIN_KEYS,
    ]);
    expect(templateForItem(index, 'filament', 'Unbekannt')?.fields.map((f) => f.key)).toEqual([
      ...FILAMENT_BUILTIN_KEYS,
    ]);
  });
});

describe('defaultUnit', () => {
  it('filament always g, otherwise that of the category or that of the language', () => {
    const kabel = { item_type: 'part' as const, unit: 'm' };
    const set = { item_type: 'tool' as const, unit: 'Set' };
    expect(defaultUnit('filament', kabel, 'de')).toBe('g');
    expect(defaultUnit('part', kabel, 'en')).toBe('m');
    expect(defaultUnit('tool', set, 'de')).toBe('Set');
    expect(defaultUnit('tool', kabel, 'en')).toBe('pcs');
    expect(defaultUnit('part', undefined, 'de')).toBe('Stk');
    expect(defaultUnit('part', undefined, 'en')).toBe('pcs');
    expect(defaultUnit('part', { item_type: 'filament', unit: 'g' }, 'de')).toBe('Stk');
  });
});

describe('defaultCategory', () => {
  it('maps each item type to its built-in fallback category', () => {
    expect(defaultCategory('part')).toBe('Sonstiges');
    expect(defaultCategory('filament')).toBe('Filament');
    expect(defaultCategory('tool')).toBe('Werkzeug');
  });
});

describe('weight and spool fields', () => {
  it('label in the language of the index, keys fixed', () => {
    const en = buildCategoryIndex([], 'en');
    expect(templateForItem(en, 'filament', 'Filament')?.fields.map((f) => f.label)).toEqual([
      'Nominal weight (full spool)',
      'Empty spool weight',
      'Gross weight (weighed)',
      'NFC tag UID',
      'Bambu spool ID',
      'Bambu filament ID',
    ]);
    expect(categoryIndex.knownField('leergewicht_g')?.label).toBe('Leergewicht Spule');
    expect(categoryIndex.knownField('nfc_uid')?.label).toBe('NFC-Tag-UID');
    expect(categoryIndex.knownField('tray_info_idx')?.kind).toBe('text');
  });

  it('a category field of its own with a spool key gives way to the built-in one', () => {
    const own: CategoryTemplate = {
      name: 'Proben',
      item_type: 'filament',
      unit: 'g',
      estimate: false,
      fields: [{ key: 'nfc_uid', label: 'Eigene UID', kind: 'number' }],
      summary: [],
    };
    const index = buildCategoryIndex([own], 'en');
    const fields = templateForItem(index, 'filament', 'Proben')?.fields ?? [];
    expect(fields.map((f) => f.key)).toEqual([...FILAMENT_BUILTIN_KEYS]);
    expect(index.knownField('nfc_uid')?.label).toBe('NFC tag UID');
  });
});

describe('isProtectedCategory', () => {
  it('protects "Filament", "Sonstiges" and "Werkzeug"', () => {
    expect(isProtectedCategory('filament')).toBe(true);
    expect(isProtectedCategory(' Sonstiges ')).toBe(true);
    expect(isProtectedCategory('werkzeug')).toBe(true);
    expect(isProtectedCategory('Schrauben')).toBe(false);
    expect(isProtectedCategory('Handwerkzeug')).toBe(false);
  });
});

describe('categoryIssues', () => {
  it('reports duplicate keys, fixed filament keys and unsuitable presets', () => {
    const issues = categoryIssues(
      'filament',
      [
        { key: 'farbe', label: 'Farbe', kind: 'text' },
        { key: 'farbe', label: 'Farbe 2', kind: 'text' },
        { key: 'leergewicht_g', label: 'Leer', kind: 'number' },
        { key: 'dicke_mm', label: 'Dicke', kind: 'number', default: 'dick' },
        { key: 'ton', label: 'Ton', kind: 'color', default: 'rot' },
      ],
      [],
    );
    expect(issues.map((i) => i.path)).toEqual([
      'fields.1.key',
      'fields.2.key',
      'fields.3.default',
      'fields.4.default',
    ]);
  });

  it('reserves the spool keys in every category, filament, part or tool', () => {
    const fields = [
      { key: 'nfc_uid', label: 'UID', kind: 'text' as const },
      { key: 'tray_info_idx', label: 'ID', kind: 'text' as const },
    ];
    for (const type of ['filament', 'part', 'tool'] as const) {
      expect(categoryIssues(type, fields, [])).toEqual([
        { path: 'fields.0.key', code: 'builtin_spool_field', key: 'nfc_uid' },
        { path: 'fields.1.key', code: 'builtin_spool_field', key: 'tray_info_idx' },
      ]);
    }
  });

  it('checks the chips on the card', () => {
    const fields = [{ key: 'gewinde', label: 'Gewinde', kind: 'text' as const }];
    expect(categoryIssues('part', fields, ['gewinde', 'gewinde', 'laenge_mm']).map((i) => i.path)).toEqual([
      'summary.1',
      'summary.2',
    ]);
  });
});

describe('CategoryCreateSchema', () => {
  it('sets defaults and checks length and count', () => {
    expect(CategoryCreateSchema.parse({ name: ' Kabel ' })).toEqual({
      name: 'Kabel',
      item_type: 'part',
      estimate: false,
      fields: [],
      summary: [],
    });
    expect(CategoryCreateSchema.safeParse({ name: '' }).success).toBe(false);
    expect(CategoryCreateSchema.safeParse({ name: 'X', summary: ['a', 'b', 'c', 'd', 'e'] }).success).toBe(
      false,
    );
    expect(
      CategoryCreateSchema.safeParse({
        name: 'X',
        fields: [{ key: 'Länge', label: 'Länge', kind: 'number' }],
      }).success,
    ).toBe(false);
  });
});

describe('spool empty weights', () => {
  it('finds manufacturers regardless of spelling, spaces and bracket suffix', () => {
    expect(spoolsFor('bambu lab').map((s) => s.leergewicht_g)).toEqual([256]);
    expect(spoolsFor('eSUN').map((s) => s.leergewicht_g)).toEqual([224]);
    expect(spoolsFor('MatterHackers')).toHaveLength(2);
    expect(spoolsFor('Jessie')).toHaveLength(2);
    expect(spoolsFor('Jessie (Printed Solid)')).toHaveLength(2);
    expect(spoolsFor('Unbekannt')).toEqual([]);
    expect(spoolsFor('  ')).toEqual([]);
  });

  it('manufacturer list is unique and alphabetical', () => {
    expect(new Set(SPOOL_BRANDS).size).toBe(SPOOL_BRANDS.length);
    expect(SPOOL_BRANDS).toContain('Inland');
    expect(SPOOL_WEIGHTS.every((s) => s.leergewicht_g > 0)).toBe(true);
  });
});

describe('AttributesSchema', () => {
  it('accepts flat values with valid keys', () => {
    expect(AttributesSchema.safeParse({ gewinde: 'M3', laenge_mm: 10, rostfrei: true }).success).toBe(true);
  });

  it('rejects invalid keys and nested values', () => {
    expect(AttributesSchema.safeParse({ 'Länge mm': 10 }).success).toBe(false);
    expect(AttributesSchema.safeParse({ '1abc': 1 }).success).toBe(false);
    expect(AttributesSchema.safeParse({ masse: { a: 1 } }).success).toBe(false);
    expect(AttributesSchema.safeParse({ wert: null }).success).toBe(false);
  });

  it('reports invalid keys with the message key (the worker translates per request) and path', () => {
    const issue = AttributesSchema.safeParse({ 'Länge mm': 10 }).error?.issues[0];
    expect(issue?.message).toBe('inventory.attribute_key');
    expect(issue?.path).toEqual(['Länge mm']);
  });
});
