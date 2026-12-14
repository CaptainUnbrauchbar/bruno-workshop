import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HSL,
  QUICK_COLORS,
  findQuickColor,
  hexToHsl,
  hslToHex,
  isCustomColor,
  sliderTracks,
} from '../../../../src/client/lib/inventory/colors';

describe('quick colours', () => {
  it('finds a preset regardless of case', () => {
    expect(findQuickColor('#d32f2f')?.name).toBe('red');
    expect(findQuickColor('#D32F2F')?.name).toBe('red');
  });

  it('treats a preset as not custom', () => {
    expect(isCustomColor('#1a1a1a')).toBe(false);
  });

  it('treats any other valid hex as custom', () => {
    expect(isCustomColor('#123456')).toBe(true);
    expect(isCustomColor('#abcdef')).toBe(true);
  });

  it('treats empty or invalid values as not custom', () => {
    expect(isCustomColor('')).toBe(false);
    expect(isCustomColor('#12')).toBe(false);
    expect(isCustomColor('red')).toBe(false);
  });
});

describe('hex and HSL', () => {
  it('converts known colours', () => {
    expect(hexToHsl('#FF0000')).toEqual({ h: 0, s: 100, l: 50 });
    expect(hexToHsl('#000000')).toEqual({ h: 0, s: 0, l: 0 });
    expect(hexToHsl('#ffffff')).toEqual({ h: 0, s: 0, l: 100 });
    const blue = hexToHsl('#1976D2');
    expect(Math.round(blue.h)).toBe(210);
    expect(Math.round(blue.s)).toBe(79);
    expect(Math.round(blue.l)).toBe(46);
    expect(hslToHex({ h: 120, s: 100, l: 25 })).toBe('#008000');
    expect(hslToHex({ h: 0, s: 0, l: 50 })).toBe('#808080');
  });

  it('gives the same hex back without a slider moved', () => {
    const samples = [...QUICK_COLORS.map((color) => color.hex), '#123456', '#ABCDEF', '#FE01A2', '#010101'];
    for (const hex of samples) expect(hslToHex(hexToHsl(hex))).toBe(hex);
  });

  it('writes capitals, keeps values in range and wraps the hue', () => {
    expect(hslToHex({ h: 360, s: 100, l: 50 })).toBe('#FF0000');
    expect(hslToHex({ h: 0, s: 150, l: -5 })).toBe('#000000');
    expect(hslToHex({ h: 210, s: 70, l: 50 })).toMatch(/^#[0-9A-F]{6}$/);
  });

  it('starts from a default for empty or invalid values', () => {
    expect(hexToHsl('')).toEqual(DEFAULT_HSL);
    expect(hexToHsl('#12')).toEqual(DEFAULT_HSL);
  });
});

describe('slider tracks', () => {
  it('shows the full colour wheel for the hue and the current colour for the others', () => {
    const tracks = sliderTracks({ h: 200.4, s: 60.2, l: 40.7 });
    expect(tracks.h).toContain('hsl(0 100% 50%)');
    expect(tracks.h).toContain('hsl(360 100% 50%)');
    expect(tracks.s).toBe('linear-gradient(to right, hsl(200 0% 41%), hsl(200 100% 41%))');
    expect(tracks.l).toBe('linear-gradient(to right, hsl(200 60% 0%), hsl(200 60% 50%), hsl(200 60% 100%))');
  });
});
