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
  summaryChips,
} from '../../../../src/client/lib/inventory/attributes';
import { AttributesSchema } from '../../../../src/shared/inventory/schemas';
import { categoryIndex as index, makeItem } from '../../inventory/fixtures';

describe('normalizeAttributeKey', () => {
  it('macht aus freier Eingabe einen gültigen Key', () => {
    expect(normalizeAttributeKey('Länge (mm)')).toBe('laenge_mm');
    expect(normalizeAttributeKey('  Schlüsselweite (mm) ')).toBe('schluesselweite_mm');
    expect(normalizeAttributeKey('Größe')).toBe('groesse');
    expect(normalizeAttributeKey('Öl-Typ')).toBe('oel_typ');
  });

  it('entfernt führende Ziffern, weil Keys mit einem Buchstaben beginnen', () => {
    expect(normalizeAttributeKey('3D Druck')).toBe('d_druck');
  });

  it('liefert null, wenn nichts übrig bleibt', () => {
    expect(normalizeAttributeKey('!!!')).toBeNull();
    expect(normalizeAttributeKey('123')).toBeNull();
    expect(normalizeAttributeKey('')).toBeNull();
  });

  it('Ergebnis besteht die Schema-Prüfung', () => {
    for (const input of ['Länge (mm)', 'Größe', '3D Druck', 'a'.repeat(100)]) {
      const key = normalizeAttributeKey(input);
      expect(key).not.toBeNull();
      expect(AttributesSchema.safeParse({ [key as string]: 1 }).success, input).toBe(true);
    }
  });
});

describe('coerceAttributeValue', () => {
  it('reine Zahlen werden zu Zahlen, mit Komma oder Punkt', () => {
    expect(coerceAttributeValue('10')).toBe(10);
    expect(coerceAttributeValue('1,75')).toBe(1.75);
    expect(coerceAttributeValue(' -2.5 ')).toBe(-2.5);
  });

  it('alles andere bleibt (getrimmter) Text', () => {
    expect(coerceAttributeValue(' M3 ')).toBe('M3');
    expect(coerceAttributeValue('608ZZ')).toBe('608ZZ');
    expect(coerceAttributeValue('1.234,5')).toBe('1.234,5');
  });
});

describe('Einheit, Beschriftung, Wert', () => {
  it('Einheit aus Felddefinition, sonst aus dem Key', () => {
    expect(attributeUnit('laenge_mm')).toBe('mm');
    expect(attributeUnit('kraft_kg')).toBe('kg');
    expect(attributeUnit('temp_duese')).toBe('°C');
    expect(attributeUnit('farbe')).toBeUndefined();
    expect(
      attributeUnit('steigung', { key: 'steigung', label: 'Steigung', kind: 'number', unit: 'mm' }),
    ).toBe('mm');
  });

  it('Beschriftung aus der Vorlage, sonst aus dem Key', () => {
    expect(attributeLabel('laenge_mm', fieldFor(index, 'laenge_mm', 'Schrauben'))).toBe('Länge');
    expect(attributeLabel('kabel_laenge_m')).toBe('Kabel laenge');
  });

  it('fieldFor findet Felder auch außerhalb der eigenen Kategorie', () => {
    expect(fieldFor(index, 'kraft_kg', 'Eigene Kategorie')?.label).toBe('Haftkraft');
    expect(fieldFor(index, 'gibt_es_nicht')).toBeUndefined();
  });

  it('formatiert Werte deutsch mit Einheit', () => {
    expect(formatAttributeValue('durchmesser_mm', 1.75)).toBe('1,75 mm');
    expect(formatAttributeValue('anzahl', 3)).toBe('3');
    expect(formatAttributeValue('magnetisch', true)).toBe('ja');
    expect(formatAttributeValue('magnetisch', false)).toBe('nein');
    expect(formatAttributeValue('gewinde', 'M3')).toBe('M3');
  });
});

describe('summaryChips', () => {
  it('folgt der Reihenfolge der Vorlage und lässt leere Werte aus', () => {
    const item = makeItem({
      id: 1,
      name: 'Zylinderkopfschraube',
      category: 'Schrauben',
      attributes: { material: 'Edelstahl A2', norm: 'ISO 4762', kopfform: '', laenge_mm: 10, gewinde: 'M3' },
    });
    expect(summaryChips(index, item)).toEqual(['M3', '10 mm', 'Edelstahl A2']);
    expect(summaryChips(index, item, 2)).toEqual(['M3', '10 mm']);
  });

  it('Filament ohne eigene Filament-Kategorie nutzt „Filament“', () => {
    const item = makeItem({
      id: 2,
      name: 'PLA',
      item_type: 'filament',
      category: 'Irgendwas',
      attributes: { farbe_hex: '#FF8800', durchmesser_mm: 1.75, material: 'PLA', farbe_name: 'Orange' },
    });
    expect(summaryChips(index, item)).toEqual(['PLA', 'Orange', '1,75 mm']);
  });

  it('ohne Vorlage: die ersten Attribute, technische Filament-Werte ausgeblendet', () => {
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
  it('erst Vorlagenfelder in Vorlagenreihenfolge, dann freie Attribute', () => {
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

describe('Farben', () => {
  it('erkennt helle Farben', () => {
    expect(isLightColor('#FFFFFF')).toBe(true);
    expect(isLightColor('#f5e663')).toBe(true);
    expect(isLightColor('#1A1A1A')).toBe(false);
    expect(isLightColor('kaputt')).toBe(false);
  });

  it('prüft Hex-Farbwerte', () => {
    expect(isValidHex('#1a1A1a')).toBe(true);
    expect(isValidHex('1A1A1A')).toBe(false);
    expect(isValidHex('#FFF')).toBe(false);
  });
});
