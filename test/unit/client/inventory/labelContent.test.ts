import { describe, expect, it } from 'vitest';
import './setup';
import {
  fitFontSize,
  fitLineSize,
  itemLabelContent,
  locationLabelContent,
} from '../../../../src/client/lib/inventory/labelContent';
import { categoryIndex as index, makeItem, makeLocation } from '../../inventory/fixtures';

const spool = (name: string, attributes: Record<string, string | number>) =>
  makeItem({ id: 21, name, item_type: 'filament', category: 'Filament', unit: 'g', attributes });

describe('itemLabelContent – filament', () => {
  it('shows the colour dot and the specs needed at the printer', () => {
    const content = itemLabelContent(
      index,
      spool('PLA Basic Weiß', {
        material: 'PLA',
        zusatz: 'Basic',
        farbe_name: 'Weiß',
        farbe_hex: '#FFFFFF',
        hersteller: 'Bambu Lab',
        durchmesser_mm: 1.75,
        nenngewicht_g: 1000,
        temp_duese: '190–230',
        temp_bett: '55',
      }),
    );
    expect(content.title).toBe('PLA Basic Weiß');
    expect(content.swatch).toBe('#FFFFFF');
    // Material, variant and colour are already in the name: only the manufacturer is left.
    expect(content.subtitle).toBe('Bambu Lab');
    expect(content.specs).toEqual([
      { label: 'Düse', value: '190–230 °C' },
      { label: 'Bett', value: '55 °C' },
      { label: 'Spule', value: '1,75 mm · 1 kg' },
    ]);
  });

  it('names what a deliberately different name leaves out', () => {
    const content = itemLabelContent(
      index,
      spool('PCTG', { material: 'PCTG', farbe_name: 'Schwarz', hersteller: 'Extrudr', nenngewicht_g: 750 }),
    );
    expect(content.subtitle).toBe('Schwarz · Extrudr');
    expect(content.swatch).toBeNull();
    expect(content.specs).toEqual([{ label: 'Spule', value: '750 g' }]);
  });

  it('leaves out empty values and invalid colours', () => {
    const content = itemLabelContent(
      index,
      spool('PLA', { material: 'PLA', farbe_hex: 'rot', temp_duese: ' ' }),
    );
    expect(content).toMatchObject({ subtitle: '', swatch: null, specs: [] });
  });
});

describe('itemLabelContent – parts', () => {
  it('uses the chips of the card without what the name already says', () => {
    const content = itemLabelContent(
      index,
      makeItem({
        id: 3,
        name: 'Zylinderkopfschraube M3',
        category: 'Schrauben',
        attributes: { gewinde: 'M3', laenge_mm: 10, kopfform: 'Zylinderkopf', material: 'Edelstahl A2' },
      }),
    );
    expect(content.subtitle).toBe('10 mm · Edelstahl A2');
    expect(content.specs).toEqual([]);
    expect(content.swatch).toBeNull();
  });
});

describe('locationLabelContent', () => {
  it('puts the parent path above the name and the notes below', () => {
    const content = locationLabelContent(
      makeLocation({ id: 3, name: 'Fach 2', path: 'Regal › Box A › Fach 2', notes: ' Kleinteile ' }),
    );
    expect(content).toMatchObject({ overline: 'Regal › Box A', title: 'Fach 2', subtitle: 'Kleinteile' });
  });

  it('a top-level location has no overline', () => {
    expect(locationLabelContent(makeLocation({ id: 1, name: 'Regal' })).overline).toBe('');
  });
});

describe('fitFontSize', () => {
  it('keeps the base size when the longest word fits', () => {
    expect(fitFontSize('PLA Basic Weiß', 38, 11.5, 7)).toBe(11.5);
  });

  it('shrinks for a long compound word, in half points, not below the minimum', () => {
    const size = fitFontSize('Zylinderkopfschraube M3 × 10', 38, 11.5, 7);
    expect(size).toBeLessThan(11.5);
    expect(size * 2).toBe(Math.round(size * 2));
    expect(20 * 0.62 * size * (25.4 / 72)).toBeLessThanOrEqual(38);
    expect(fitFontSize('Donaudampfschifffahrtsgesellschaftskapitän', 38, 11.5, 7)).toBe(7);
  });

  it('an empty text keeps the base size', () => {
    expect(fitFontSize('', 38, 11.5, 7)).toBe(11.5);
  });
});

describe('fitLineSize', () => {
  it('keeps the base size when the line fits and shrinks it otherwise, not below the minimum', () => {
    expect(fitLineSize('#12', 14.4, 14, 7)).toBe(14);
    const five = fitLineSize('#12345', 14.4, 14, 7);
    expect(five).toBeLessThan(14);
    expect(five * (25.4 / 72) * 0.62 * 6).toBeLessThanOrEqual(14.4);
    expect(fitLineSize('Ort #123456789', 14.4, 14, 7)).toBe(7);
  });
});
