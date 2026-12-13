import { describe, expect, it } from 'vitest';
import { ACCENT_COLORS, accentCss, accentHex, oklchToHex } from '../../scripts/accent';

describe('Akzentfarbe (app.config.ts)', () => {
  it('rechnet oklch in #rrggbb um (Werte wie in der Tailwind-Doku)', () => {
    expect(oklchToHex('oklch(63.7% 0.237 25.331)')).toBe('#fb2c36'); // red-500
    expect(oklchToHex('oklch(62.3% 0.214 259.815)')).toBe('#2b7fff'); // blue-500
    expect(oklchToHex('oklch(100% 0 0)')).toBe('#ffffff');
    expect(oklchToHex('oklch(0% 0 0)')).toBe('#000000');
    expect(() => oklchToHex('#ffb900')).toThrow();
  });

  it('liefert alle Stufen als CSS-Variablen und den Hauptton fürs Icon', () => {
    const css = accentCss('amber');
    expect(css.startsWith(':root{--accent-50:oklch(')).toBe(true);
    expect(css.match(/--accent-\d+:/g)).toHaveLength(11);
    expect(accentHex('amber')).toBe('#ffb900');
    for (const name of ACCENT_COLORS) expect(accentHex(name)).toMatch(/^#[\da-f]{6}$/);
  });

  it('nennt bei einem unbekannten Namen die erlaubten Farben', () => {
    expect(() => accentCss('gelb')).toThrow(/Unbekannte Akzentfarbe "gelb".*amber/);
  });
});
