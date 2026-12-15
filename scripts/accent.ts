// Accent colour from app.config.ts, at build time only (Node): vite.config.ts writes the Tailwind palette as CSS
// variables into index.html; scripts/icons.ts and pwa-assets.config.ts colour the app icon with it.
import colors from 'tailwindcss/colors';

/** Colourful Tailwind palettes; the greys are left out, they do not stand out from the grey background. */
export const ACCENT_COLORS = [
  'red',
  'orange',
  'amber',
  'yellow',
  'lime',
  'green',
  'emerald',
  'teal',
  'cyan',
  'sky',
  'blue',
  'indigo',
  'violet',
  'purple',
  'fuchsia',
  'pink',
  'rose',
] as const;

export type AccentColor = (typeof ACCENT_COLORS)[number];

const SHADES = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'] as const;
type Palette = Record<(typeof SHADES)[number], string>;

/** Palette of the accent colour. Checks the name, because app.config.ts is also edited without a type check. */
export function accentPalette(name: string): Palette {
  if (!(ACCENT_COLORS as readonly string[]).includes(name)) {
    throw new Error(`app.config.ts: unknown accent colour "${name}". Allowed: ${ACCENT_COLORS.join(', ')}`);
  }
  return colors[name as AccentColor];
}

/** `:root{--accent-50:…;…}` for index.html; index.css turns it into the Tailwind colour `accent`. */
export function accentCss(name: string): string {
  const palette = accentPalette(name);
  return `:root{${SHADES.map((shade) => `--accent-${shade}:${palette[shade]}`).join(';')}}`;
}

/** The accent of the UI (shade 700, `--accent` in index.css) as `#rrggbb` – for the icon and PNG backgrounds,
 * which know no oklch. White on it stays readable. */
export function accentHex(name: string): string {
  return oklchToHex(accentPalette(name)['700']);
}

/** `oklch(82.8% 0.189 84.429)` → `#rrggbb` (through OKLab and linear sRGB, clipped outside sRGB). */
export function oklchToHex(value: string): string {
  const match = /^oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(value);
  if (!match) throw new Error(`Not an oklch colour: ${value}`);
  const l = Number(match[1]) / 100;
  const c = Number(match[2]);
  const h = (Number(match[3]) * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
  return `#${linear
    .map((x) => {
      const v = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
      return Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, '0');
    })
    .join('')}`;
}
