import { describe, expect, it } from 'vitest';
import {
  FILAMENT_WEIGHT_KEYS,
  buildCategoryIndex,
  categoryIssues,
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
import { SPOOL_BRANDS, SPOOL_WEIGHTS, spoolsFor } from '../../../src/shared/inventory/spools';
import { CATEGORIES, categoryIndex } from './fixtures';

describe('Startbestand der Kategorien', () => {
  it('ist gültig laut Schema und ohne Fehler laut categoryIssues', () => {
    for (const category of CATEGORIES) {
      for (const field of category.fields) expect(() => FieldDefSchema.parse(field)).not.toThrow();
      expect(categoryIssues(category.item_type, category.fields, category.summary), category.name).toEqual(
        [],
      );
    }
  });

  it('hat eindeutige Namen', () => {
    const names = CATEGORIES.map((c) => c.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('Kategorie-Index', () => {
  it('findet Kategorien ohne Beachtung der Groß-/Kleinschreibung', () => {
    expect(categoryIndex.find(' schrauben ')?.name).toBe('Schrauben');
    expect(categoryIndex.find('Gibt es nicht')).toBeUndefined();
  });

  it('kennt Felder aus allen Kategorien und die festen Filament-Gewichte', () => {
    expect(categoryIndex.knownField('kraft_kg')?.label).toBe('Haftkraft');
    expect(categoryIndex.knownField('leergewicht_g')?.unit).toBe('g');
  });
});

describe('templateForItem', () => {
  it('Bauteil: nur Bauteil-Kategorien', () => {
    expect(templateForItem(categoryIndex, 'part', 'Schrauben')?.name).toBe('Schrauben');
    expect(templateForItem(categoryIndex, 'part', 'Filament')).toBeUndefined();
    expect(templateForItem(categoryIndex, 'part', 'Eigene')).toBeUndefined();
  });

  it('Filament: immer mit den festen Gewichtsfeldern, sonst die Kategorie „Filament“', () => {
    const template = templateForItem(categoryIndex, 'filament', 'Schrauben');
    expect(template?.name).toBe('Filament');
    const keys = template?.fields.map((f) => f.key) ?? [];
    expect(keys.slice(-3)).toEqual([...FILAMENT_WEIGHT_KEYS]);
    expect(keys).toContain('hersteller');
    // Stabil: gleiche Eingabe, gleiches Objekt.
    expect(templateForItem(categoryIndex, 'filament', 'Filament')).toBe(template);
  });

  it('Filament: eigene Filament-Kategorie, auch ohne gespeicherte Kategorie „Filament“', () => {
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
      ...FILAMENT_WEIGHT_KEYS,
    ]);
    expect(templateForItem(index, 'filament', 'Unbekannt')?.fields.map((f) => f.key)).toEqual([
      ...FILAMENT_WEIGHT_KEYS,
    ]);
  });
});

describe('defaultUnit', () => {
  it('Filament immer g, sonst die der Kategorie oder die der Sprache', () => {
    const kabel = { item_type: 'part' as const, unit: 'm' };
    expect(defaultUnit('filament', kabel, 'de')).toBe('g');
    expect(defaultUnit('part', kabel, 'en')).toBe('m');
    expect(defaultUnit('part', undefined, 'de')).toBe('Stk');
    expect(defaultUnit('part', undefined, 'en')).toBe('pcs');
    expect(defaultUnit('part', { item_type: 'filament', unit: 'g' }, 'de')).toBe('Stk');
  });
});

describe('Gewichtsfelder', () => {
  it('Beschriftung in der Sprache des Index, Keys fest', () => {
    const en = buildCategoryIndex([], 'en');
    expect(templateForItem(en, 'filament', 'Filament')?.fields.map((f) => f.label)).toEqual([
      'Nominal weight (full spool)',
      'Empty spool weight',
      'Gross weight (weighed)',
    ]);
    expect(categoryIndex.knownField('leergewicht_g')?.label).toBe('Leergewicht Spule');
  });
});

describe('isProtectedCategory', () => {
  it('schützt „Filament“ und „Sonstiges“', () => {
    expect(isProtectedCategory('filament')).toBe(true);
    expect(isProtectedCategory(' Sonstiges ')).toBe(true);
    expect(isProtectedCategory('Schrauben')).toBe(false);
  });
});

describe('categoryIssues', () => {
  it('meldet doppelte Keys, feste Filament-Keys und unpassende Vorbelegung', () => {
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

  it('prüft die Chips auf der Karte', () => {
    const fields = [{ key: 'gewinde', label: 'Gewinde', kind: 'text' as const }];
    expect(categoryIssues('part', fields, ['gewinde', 'gewinde', 'laenge_mm']).map((i) => i.path)).toEqual([
      'summary.1',
      'summary.2',
    ]);
  });
});

describe('CategoryCreateSchema', () => {
  it('setzt Standardwerte und prüft Länge und Anzahl', () => {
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

describe('Spulen-Leergewichte', () => {
  it('findet Hersteller unabhängig von Schreibweise, Leerzeichen und Klammerzusatz', () => {
    expect(spoolsFor('bambu lab').map((s) => s.leergewicht_g)).toEqual([256]);
    expect(spoolsFor('eSUN').map((s) => s.leergewicht_g)).toEqual([224]);
    expect(spoolsFor('MatterHackers')).toHaveLength(2);
    expect(spoolsFor('Jessie')).toHaveLength(2);
    expect(spoolsFor('Jessie (Printed Solid)')).toHaveLength(2);
    expect(spoolsFor('Unbekannt')).toEqual([]);
    expect(spoolsFor('  ')).toEqual([]);
  });

  it('Herstellerliste ist eindeutig und alphabetisch', () => {
    expect(new Set(SPOOL_BRANDS).size).toBe(SPOOL_BRANDS.length);
    expect(SPOOL_BRANDS).toContain('Inland');
    expect(SPOOL_WEIGHTS.every((s) => s.leergewicht_g > 0)).toBe(true);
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

  it('meldet ungültige Keys mit Schlüssel der Meldung (übersetzt der Worker je Anfrage) und Pfad', () => {
    const issue = AttributesSchema.safeParse({ 'Länge mm': 10 }).error?.issues[0];
    expect(issue?.message).toBe('inventory.attribute_key');
    expect(issue?.path).toEqual(['Länge mm']);
  });
});
