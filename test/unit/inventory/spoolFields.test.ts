import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EXTRA_FILAMENT_IDS,
  DEFAULT_FIBRE_FILAMENT_IDS,
  DEFAULT_FILAMENT_IDS,
  changedKeptAttributes,
  defaultFilamentId,
  effectiveFilamentId,
  keptAttributeKeys,
  mergeAttributesPatch,
  normalizeFilamentId,
  normalizeNfcUid,
  normalizeSpoolFields,
  normalizeTrayUuid,
} from '../../../src/shared/inventory/spoolFields';
import { CATEGORIES } from './fixtures';

const TRAY_UUID = 'A1B2C3D4E5F60718293A4B5C6D7E8F90';

describe('normalizeNfcUid', () => {
  it('removes spaces, colons and dashes and writes upper case', () => {
    expect(normalizeNfcUid('04:a1:b2:c3:d4:e5:f6')).toBe('04A1B2C3D4E5F6');
    expect(normalizeNfcUid(' 04 A1 B2 C3 D4 E5 F6 ')).toBe('04A1B2C3D4E5F6');
    expect(normalizeNfcUid('04-a1-b2-c3-d4-e5-f6')).toBe('04A1B2C3D4E5F6');
  });

  it('accepts 4, 7 and 10 bytes only', () => {
    expect(normalizeNfcUid('DEADBEEF')).toBe('DEADBEEF');
    expect(normalizeNfcUid('04A1B2C3D4E5F60718A9')).toBe('04A1B2C3D4E5F60718A9');
    expect(normalizeNfcUid('04A1B2C3D4E5')).toBeNull(); // 6 bytes
    expect(normalizeNfcUid('04A1B2C3D4E5F6A')).toBeNull(); // odd
    expect(normalizeNfcUid('04A1B2C3D4E5G6')).toBeNull(); // not hex
    expect(normalizeNfcUid('')).toBeNull();
    expect(normalizeNfcUid(4123456789)).toBeNull(); // a number loses leading zeros: text only
  });
});

describe('normalizeTrayUuid', () => {
  it('writes 32 hex digits in upper case', () => {
    expect(normalizeTrayUuid(TRAY_UUID.toLowerCase())).toBe(TRAY_UUID);
    expect(normalizeTrayUuid('a1b2c3d4-e5f6-0718-293a-4b5c6d7e8f90')).toBe(TRAY_UUID);
  });

  it('refuses other lengths, non-hex and the all-zero ID of an empty slot', () => {
    expect(normalizeTrayUuid(TRAY_UUID.slice(1))).toBeNull();
    expect(normalizeTrayUuid(`${TRAY_UUID}0`)).toBeNull();
    expect(normalizeTrayUuid(TRAY_UUID.replace('A', 'X'))).toBeNull();
    expect(normalizeTrayUuid('0'.repeat(32))).toBeNull();
    expect(normalizeTrayUuid(null)).toBeNull();
  });
});

describe('normalizeFilamentId', () => {
  it('trims and keeps the case (own presets are case-sensitive)', () => {
    expect(normalizeFilamentId(' GFL99 ')).toBe('GFL99');
    expect(normalizeFilamentId('P4d64437')).toBe('P4d64437');
  });

  it('refuses spaces, punctuation and odd lengths', () => {
    expect(normalizeFilamentId('GF L99')).toBeNull();
    expect(normalizeFilamentId('GFL99;')).toBeNull();
    expect(normalizeFilamentId('G')).toBeNull();
    expect(normalizeFilamentId('G'.repeat(17))).toBeNull();
  });
});

describe('defaultFilamentId', () => {
  it('has a default for every material option of the built-in category “Filament”', () => {
    const material = CATEGORIES.find((c) => c.name === 'Filament')?.fields.find((f) => f.key === 'material');
    const options = material?.options ?? [];
    expect(options.length).toBeGreaterThan(0);
    expect(Object.keys(DEFAULT_FILAMENT_IDS).sort()).toEqual([...options].sort());
    for (const option of options) expect(defaultFilamentId(option), option).toMatch(/^GF[A-Z]\d{2}$/);
  });

  it('maps the materials to the generic Bambu profiles', () => {
    expect(defaultFilamentId('PLA')).toBe('GFL99');
    expect(defaultFilamentId('PLA Matte')).toBe('GFL99');
    expect(defaultFilamentId('PETG')).toBe('GFG99');
    expect(defaultFilamentId('PETG Matte')).toBe('GFG99');
    expect(defaultFilamentId('TPU')).toBe('GFU99');
    expect(defaultFilamentId('ABS')).toBe('GFB99');
    expect(defaultFilamentId('ASA')).toBe('GFB98');
    expect(defaultFilamentId('PA')).toBe('GFN99');
    expect(defaultFilamentId('PC')).toBe('GFC99');
  });

  it('ignores case and spacing, falls back to the first word, else null', () => {
    expect(defaultFilamentId('  petg   matte ')).toBe('GFG99');
    expect(defaultFilamentId('PLA Basic')).toBe('GFL99');
    expect(defaultFilamentId('PLA+')).toBe('GFL99');
    expect(defaultFilamentId('PETG Translucent')).toBe('GFG99');
    expect(defaultFilamentId('PEEK')).toBeNull();
    expect(defaultFilamentId('')).toBeNull();
    expect(defaultFilamentId(' + ')).toBeNull();
    expect(defaultFilamentId(undefined)).toBeNull();
    expect(defaultFilamentId(12)).toBeNull();
  });

  it('maps further materials and variants to their generic Bambu profiles', () => {
    expect(defaultFilamentId('PCTG')).toBe('GFG97');
    expect(defaultFilamentId('pctg')).toBe('GFG97');
    expect(defaultFilamentId('PETG HF')).toBe('GFG96');
    expect(defaultFilamentId('PETG-HF')).toBe('GFG96');
    expect(defaultFilamentId('PLA Silk')).toBe('GFL96');
    expect(defaultFilamentId('PLA High Speed')).toBe('GFL95');
    expect(defaultFilamentId('PP')).toBe('GFP97');
    expect(defaultFilamentId('PE')).toBe('GFP99');
    expect(defaultFilamentId('PPS')).toBe('GFT97');
    expect(defaultFilamentId('HIPS')).toBe('GFS98');
    expect(defaultFilamentId('PVA')).toBe('GFS99');
    expect(defaultFilamentId('BVOH')).toBe('GFS97');
    expect(defaultFilamentId('PHA')).toBe('GFR98');
    expect(defaultFilamentId('EVA')).toBe('GFR99');
    for (const id of Object.values(DEFAULT_EXTRA_FILAMENT_IDS)) expect(id).toMatch(/^GF[A-Z]9\d$/);
  });

  it('the longest leading words decide: more specific variants win over their base', () => {
    expect(defaultFilamentId('PLA Silk Rainbow')).toBe('GFL96');
    expect(defaultFilamentId('PLA+ Silk')).toBe('GFL96');
    expect(defaultFilamentId('PETG HF Black')).toBe('GFG96');
    expect(defaultFilamentId('PLA Matte Wood')).toBe('GFL99');
    // A fibre variant without a generic profile falls back to its (now known) base material.
    expect(defaultFilamentId('PPS-GF')).toBe('GFT97');
    expect(defaultFilamentId('PCTG-CF')).toBe('GFG97');
    expect(defaultFilamentId('PP-CF')).toBe('GFP96');
  });

  it('gives fibre-filled materials the generic profile of their variant', () => {
    expect(defaultFilamentId('PLA-CF')).toBe('GFL98');
    expect(defaultFilamentId('PETG-CF')).toBe('GFG98');
    expect(defaultFilamentId('PA-CF')).toBe('GFN98');
    expect(defaultFilamentId('PPA-CF')).toBe('GFN97');
    expect(defaultFilamentId('PPA-GF')).toBe('GFN96');
    expect(defaultFilamentId('PP-CF')).toBe('GFP96');
    expect(defaultFilamentId('PP-GF')).toBe('GFP95');
    expect(defaultFilamentId('PE-CF')).toBe('GFP98');
    expect(defaultFilamentId('PPS-CF')).toBe('GFT98');
    for (const id of Object.values(DEFAULT_FIBRE_FILAMENT_IDS)) expect(id).toMatch(/^GF[A-Z]9\d$/);
  });

  it('finds the fibre however it is written, also after other words', () => {
    expect(defaultFilamentId('petg cf')).toBe('GFG98');
    expect(defaultFilamentId('PETG+CF')).toBe('GFG98');
    expect(defaultFilamentId('PETG-rCF')).toBe('GFG98');
    expect(defaultFilamentId('PLA-CF Matte')).toBe('GFL98');
    expect(defaultFilamentId('PETG Matte CF')).toBe('GFG98');
    expect(defaultFilamentId('PA-CF15')).toBe('GFN98');
  });

  it('polyamides by their type share the PA profiles; PPA stays apart', () => {
    expect(defaultFilamentId('PA6-CF')).toBe('GFN98');
    expect(defaultFilamentId('PA12 CF')).toBe('GFN98');
    expect(defaultFilamentId('PAHT-CF')).toBe('GFN98');
    expect(defaultFilamentId('PA6')).toBe('GFN99');
    expect(defaultFilamentId('PPA')).toBeNull();
  });

  it('a fibre variant without a generic profile gets the one of its base material', () => {
    expect(defaultFilamentId('ASA-CF')).toBe('GFB98');
    expect(defaultFilamentId('ABS-GF')).toBe('GFB99');
    expect(defaultFilamentId('PA6-GF')).toBe('GFN99');
    expect(defaultFilamentId('PC-CF')).toBe('GFC99');
    expect(defaultFilamentId('PET-CF')).toBeNull();
  });
});

describe('effectiveFilamentId', () => {
  it('prefers the ID set by hand, otherwise the material; never for parts', () => {
    expect(effectiveFilamentId('filament', { material: 'PLA', tray_info_idx: 'GFA00' })).toBe('GFA00');
    expect(effectiveFilamentId('filament', { material: 'PLA' })).toBe('GFL99');
    expect(effectiveFilamentId('filament', { material: 'PCTG' })).toBe('GFG97');
    expect(effectiveFilamentId('filament', { material: 'PEEK' })).toBeNull();
    expect(effectiveFilamentId('part', { material: 'PLA' })).toBeNull();
  });
});

describe('normalizeSpoolFields', () => {
  it('normalises the three fields of a filament', () => {
    const { attributes, issues } = normalizeSpoolFields('filament', {
      material: 'PLA',
      nfc_uid: '04:a1:b2:c3:d4:e5:f6',
      bambu_tray_uuid: TRAY_UUID.toLowerCase(),
      tray_info_idx: ' GFL99 ',
    });
    expect(issues).toEqual([]);
    expect(attributes).toEqual({
      material: 'PLA',
      nfc_uid: '04A1B2C3D4E5F6',
      bambu_tray_uuid: TRAY_UUID,
      tray_info_idx: 'GFL99',
    });
  });

  it('drops empty values and returns the same object when nothing changes', () => {
    const plain = { material: 'PLA', nfc_uid: '04A1B2C3D4E5F6' };
    expect(normalizeSpoolFields('filament', plain).attributes).toBe(plain);
    const blank = { material: 'PLA', nfc_uid: ' ', tray_info_idx: '' };
    expect(normalizeSpoolFields('filament', blank)).toEqual({ attributes: { material: 'PLA' }, issues: [] });
    expect(blank).toEqual({ material: 'PLA', nfc_uid: ' ', tray_info_idx: '' }); // input untouched
  });

  it('reports invalid values and spool fields on parts', () => {
    expect(normalizeSpoolFields('filament', { nfc_uid: '123', bambu_tray_uuid: 5 }).issues).toEqual([
      { key: 'nfc_uid', code: 'invalid' },
      { key: 'bambu_tray_uuid', code: 'invalid' },
    ]);
    expect(normalizeSpoolFields('part', { nfc_uid: '04A1B2C3D4E5F6', tray_info_idx: '' })).toEqual({
      attributes: { nfc_uid: '04A1B2C3D4E5F6' },
      issues: [{ key: 'nfc_uid', code: 'filament_only' }],
    });
  });
});

describe('mergeAttributesPatch', () => {
  const stored = {
    material: 'PLA',
    farbe_name: 'Weiß',
    leergewicht_g: 200,
    bruttogewicht_g: 1100,
    nfc_uid: '04A1B2C3D4E5F6',
    bambu_tray_uuid: TRAY_UUID,
    tray_info_idx: 'GFA00',
  };

  it('replaces the other attributes as a whole but keeps spool fields and the gross weight left out', () => {
    const { attributes, kept } = mergeAttributesPatch(stored, { material: 'PETG' }, 'filament');
    expect(attributes).toEqual({
      material: 'PETG',
      nfc_uid: '04A1B2C3D4E5F6',
      bambu_tray_uuid: TRAY_UUID,
      tray_info_idx: 'GFA00',
      bruttogewicht_g: 1100,
    });
    expect(kept).toEqual(['nfc_uid', 'bambu_tray_uuid', 'tray_info_idx', 'bruttogewicht_g']);
  });

  it('a kept key that is sent wins; null removes any key; an empty text stays for the normaliser', () => {
    const { attributes, kept } = mergeAttributesPatch(
      stored,
      {
        material: 'PLA',
        farbe_name: null,
        bruttogewicht_g: 900,
        nfc_uid: '04:11:22:33:44:55:66',
        bambu_tray_uuid: null,
        tray_info_idx: '',
      },
      'filament',
    );
    expect(attributes).toEqual({
      material: 'PLA',
      bruttogewicht_g: 900,
      nfc_uid: '04:11:22:33:44:55:66',
      tray_info_idx: '',
    });
    expect(kept).toEqual([]);
    expect(normalizeSpoolFields('filament', attributes).attributes).toEqual({
      material: 'PLA',
      bruttogewicht_g: 900,
      nfc_uid: '04112233445566',
    });
  });

  it('a kept key the stored item lacks stays absent', () => {
    expect(mergeAttributesPatch({ material: 'PLA' }, { material: 'PLA' }, 'filament').attributes).toEqual({
      material: 'PLA',
    });
  });

  it('for parts and tools the gross weight is an ordinary attribute', () => {
    const part = { gewicht: 'leicht', bruttogewicht_g: 50 };
    expect(mergeAttributesPatch(part, { gewicht: 'schwer' }, 'part')).toEqual({
      attributes: { gewicht: 'schwer' },
      kept: ['nfc_uid', 'bambu_tray_uuid', 'tray_info_idx'],
    });
    expect(keptAttributeKeys('tool')).not.toContain('bruttogewicht_g');
  });
});

describe('changedKeptAttributes', () => {
  const stored = {
    material: 'PLA',
    bruttogewicht_g: 1100,
    nfc_uid: '04A1B2C3D4E5F6',
    tray_info_idx: 'GFA00',
  };

  it('leaves out unchanged spool fields and gross weight and keeps the other attributes', () => {
    expect(changedKeptAttributes(stored, { ...stored, material: 'PETG' }, 'filament')).toEqual({
      material: 'PETG',
    });
  });

  it('sends a changed value, and a removed one as null', () => {
    expect(
      changedKeptAttributes(
        stored,
        { material: 'PLA', bruttogewicht_g: 950, nfc_uid: '04112233445566', bambu_tray_uuid: TRAY_UUID },
        'filament',
      ),
    ).toEqual({
      material: 'PLA',
      bruttogewicht_g: 950,
      nfc_uid: '04112233445566',
      bambu_tray_uuid: TRAY_UUID,
      tray_info_idx: null,
    });
  });

  it('an item that becomes a part sends its gross weight like any attribute', () => {
    const next = { material: 'PLA', bruttogewicht_g: 1100, tray_info_idx: 'GFA00' };
    expect(changedKeptAttributes(stored, next, 'part')).toMatchObject({
      bruttogewicht_g: 1100,
      nfc_uid: null,
    });
  });
});
