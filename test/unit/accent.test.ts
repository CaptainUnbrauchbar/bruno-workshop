import { describe, expect, it } from 'vitest';
import { ACCENT_COLORS, accentCss, accentHex, accentPalette, oklchToHex } from '../../scripts/accent';

describe('accent colour (app.config.ts)', () => {
  it('converts oklch to #rrggbb (values as in the Tailwind docs)', () => {
    expect(oklchToHex('oklch(63.7% 0.237 25.331)')).toBe('#fb2c36'); // red-500
    expect(oklchToHex('oklch(62.3% 0.214 259.815)')).toBe('#2b7fff'); // blue-500
    expect(oklchToHex('oklch(100% 0 0)')).toBe('#ffffff');
    expect(oklchToHex('oklch(0% 0 0)')).toBe('#000000');
    expect(() => oklchToHex('#ffb900')).toThrow();
  });

  it('returns all shades as CSS variables and the main tone for the icon', () => {
    const css = accentCss('amber');
    expect(css.startsWith(':root{--accent-50:oklch(')).toBe(true);
    expect(css.match(/--accent-\d+:/g)).toHaveLength(11);
    expect(accentHex('amber')).toBe('#bb4d00');
    for (const name of ACCENT_COLORS) expect(accentHex(name)).toMatch(/^#[\da-f]{6}$/);
  });

  it("gives the default teal OrcaSlicer's tones: fill 700, hover 800, mark 600 (index.css relies on it)", () => {
    const palette = accentPalette('teal');
    expect(oklchToHex(palette['700'])).toBe('#00786f');
    expect(oklchToHex(palette['800'])).toBe('#005f5a');
    expect(oklchToHex(palette['600'])).toBe('#009689');
    expect(accentHex('teal')).toBe('#00786f');
  });

  it('names the allowed colours for an unknown name', () => {
    expect(() => accentCss('gelb')).toThrow(/unknown accent colour "gelb".*amber/);
  });
});
