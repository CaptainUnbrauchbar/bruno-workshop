import { describe, expect, it } from 'vitest';
import './setup';
import {
  attributeLabel,
  attributeRows,
  attributeUnit,
  coerceAttributeValue,
  fieldFor,
  formatAttributeValue,
  isLightColor,
  isValidHex,
  normalizeAttributeKey,
  spoolRows,
  summaryChips,
} from '../../../../src/client/lib/inventory/attributes';
import { buildCategoryIndex } from '../../../../src/shared/inventory/categories';
import { AttributesSchema } from '../../../../src/shared/inventory/schemas';
import { categoryIndex as index, makeItem } from '../../inventory/fixtures';

describe('normalizeAttributeKey', () => {
  it('turns free input into a valid key', () => {
    expect(normalizeAttributeKey('Länge (mm)')).toBe('laenge_mm');
    expect(normalizeAttributeKey('  Schlüsselweite (mm) ')).toBe('schluesselweite_mm');
    expect(normalizeAttributeKey('Größe')).toBe('groesse');
    expect(normalizeAttributeKey('Öl-Typ')).toBe('oel_typ');
  });

  it('removes leading digits because keys begin with a letter', () => {
    expect(normalizeAttributeKey('3D Druck')).toBe('d_druck');
  });

  it('returns null if nothing is left', () => {
    expect(normalizeAttributeKey('!!!')).toBeNull();
    expect(normalizeAttributeKey('123')).toBeNull();
    expect(normalizeAttributeKey('')).toBeNull();
  });

  it('result passes the schema check', () => {
    for (const input of ['Länge (mm)', 'Größe', '3D Druck', 'a'.repeat(100)]) {
      const key = normalizeAttributeKey(input);
      expect(key).not.toBeNull();
      expect(AttributesSchema.safeParse({ [key as string]: 1 }).success, input).toBe(true);
    }
  });
});

describe('coerceAttributeValue', () => {
  it('plain numbers become numbers, with comma or point', () => {
    expect(coerceAttributeValue('10')).toBe(10);
    expect(coerceAttributeValue('1,75')).toBe(1.75);
    expect(coerceAttributeValue(' -2.5 ')).toBe(-2.5);
  });

  it('everything else stays (trimmed) text', () => {
    expect(coerceAttributeValue(' M3 ')).toBe('M3');
    expect(coerceAttributeValue('608ZZ')).toBe('608ZZ');
    expect(coerceAttributeValue('1.234,5')).toBe('1.234,5');
  });
});

describe('unit, label, value', () => {
  it('unit from the field definition, otherwise from the key', () => {
    expect(attributeUnit('laenge_mm')).toBe('mm');
    expect(attributeUnit('kraft_kg')).toBe('kg');
    expect(attributeUnit('temp_duese')).toBe('°C');
    expect(attributeUnit('farbe')).toBeUndefined();
    expect(
      attributeUnit('steigung', { key: 'steigung', label: 'Steigung', kind: 'number', unit: 'mm' }),
    ).toBe('mm');
  });

  it('label from the template, otherwise from the key', () => {
    expect(attributeLabel('laenge_mm', fieldFor(index, 'laenge_mm', 'Schrauben'))).toBe('Länge');
    expect(attributeLabel('kabel_laenge_m')).toBe('Kabel laenge');
  });

  it('fieldFor finds fields outside the own category too', () => {
    expect(fieldFor(index, 'kraft_kg', 'Eigene Kategorie')?.label).toBe('Haftkraft');
    expect(fieldFor(index, 'gibt_es_nicht')).toBeUndefined();
  });

  it('formats values in German with unit', () => {
    expect(formatAttributeValue('durchmesser_mm', 1.75)).toBe('1,75 mm');
    expect(formatAttributeValue('anzahl', 3)).toBe('3');
    expect(formatAttributeValue('magnetisch', true)).toBe('ja');
    expect(formatAttributeValue('magnetisch', false)).toBe('nein');
    expect(formatAttributeValue('gewinde', 'M3')).toBe('M3');
  });
});

describe('summaryChips', () => {
  it('follows the order of the template and omits empty values', () => {
    const item = makeItem({
      id: 1,
      name: 'Zylinderkopfschraube',
      category: 'Schrauben',
      attributes: { material: 'Edelstahl A2', norm: 'ISO 4762', kopfform: '', laenge_mm: 10, gewinde: 'M3' },
    });
    expect(summaryChips(index, item)).toEqual(['M3', '10 mm', 'Edelstahl A2']);
    expect(summaryChips(index, item, 2)).toEqual(['M3', '10 mm']);
  });

  it('filament without a filament category of its own uses "Filament"', () => {
    const item = makeItem({
      id: 2,
      name: 'PLA',
      item_type: 'filament',
      category: 'Irgendwas',
      attributes: { farbe_hex: '#FF8800', durchmesser_mm: 1.75, material: 'PLA', farbe_name: 'Orange' },
    });
    expect(summaryChips(index, item)).toEqual(['PLA', 'Orange', '1,75 mm']);
  });

  it('without a template: the first attributes, technical filament values hidden', () => {
    const item = makeItem({
      id: 3,
      name: 'Kabel',
      category: 'Elektronik',
      attributes: { farbe_hex: '#000000', querschnitt_mm: 0.5, laenge_m: 10 },
    });
    expect(summaryChips(index, item)).toEqual(['0,5 mm', '10 m']);
  });
});

describe('attributeRows', () => {
  it('template fields first in template order, then free attributes', () => {
    const item = makeItem({
      id: 1,
      name: 'Schraube',
      category: 'Schrauben',
      attributes: { schluesselweite_mm: 2.5, material: 'Stahl verzinkt', gewinde: 'M3' },
    });
    expect(attributeRows(index, item).map((r) => [r.label, r.value])).toEqual([
      ['Gewinde', 'M3'],
      ['Material', 'Stahl verzinkt'],
      ['Schluesselweite', '2,5 mm'],
    ]);
  });
});

describe('colours', () => {
  it('recognises light colours', () => {
    expect(isLightColor('#FFFFFF')).toBe(true);
    expect(isLightColor('#f5e663')).toBe(true);
    expect(isLightColor('#1A1A1A')).toBe(false);
    expect(isLightColor('kaputt')).toBe(false);
  });

  it('checks hex colour values', () => {
    expect(isValidHex('#1a1A1a')).toBe(true);
    expect(isValidHex('1A1A1A')).toBe(false);
    expect(isValidHex('#FFF')).toBe(false);
  });
});

describe('spool fields in the display', () => {
  const spool = (attributes: Record<string, string | number>, filament_id: string | null) =>
    makeItem({
      id: 20,
      name: 'PLA Weiß',
      item_type: 'filament',
      category: 'Filament',
      unit: 'g',
      attributes,
      filament_id,
    });

  it('have their own rows; a derived filament ID is marked as such', () => {
    const item = spool({ material: 'PLA', nfc_uid: '04A1B2C3D4E5F6' }, 'GFL99');
    expect(spoolRows(index, item)).toEqual([
      { key: 'nfc_uid', label: 'NFC-Tag-UID', value: '04A1B2C3D4E5F6', derived: false },
      { key: 'tray_info_idx', label: 'Bambu-Filament-ID', value: 'GFL99', derived: true },
    ]);
    expect(attributeRows(index, item).map((r) => r.key)).toEqual(['material']);
  });

  it('a filament ID set by hand is not derived; parts have no spool rows', () => {
    const item = spool({ material: 'PLA', tray_info_idx: 'GFA00' }, 'GFA00');
    expect(spoolRows(index, item)).toEqual([
      { key: 'tray_info_idx', label: 'Bambu-Filament-ID', value: 'GFA00', derived: false },
    ]);
    expect(spoolRows(index, makeItem({ id: 21, name: 'Box' }))).toEqual([]);
  });

  it('never become chips on the card', () => {
    const noSummary = buildCategoryIndex([], 'de');
    const item = spool({ nfc_uid: '04A1B2C3D4E5F6', bambu_tray_uuid: 'A'.repeat(32), material: 'PLA' }, null);
    expect(summaryChips(noSummary, item)).toEqual(['PLA']);
  });
});
