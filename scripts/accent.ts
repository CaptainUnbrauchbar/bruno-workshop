// Akzentfarbe aus app.config.ts, nur zur Build-Zeit (Node): vite.config.ts schreibt die Tailwind-Palette als
// CSS-Variablen in index.html, scripts/icons.ts und pwa-assets.config.ts färben damit das App-Icon.
import colors from 'tailwindcss/colors';

/** Bunte Tailwind-Paletten; Grautöne fehlen, weil sie sich vom grauen Hintergrund nicht abheben. */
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

export interface AppConfig {
  accentColor: AccentColor;
}

const SHADES = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'] as const;
type Palette = Record<(typeof SHADES)[number], string>;

/** Palette zur Akzentfarbe. Prüft den Namen, weil app.config.ts auch ohne Typprüfung bearbeitet wird. */
export function accentPalette(name: string): Palette {
  if (!(ACCENT_COLORS as readonly string[]).includes(name)) {
    throw new Error(`app.config.ts: Unbekannte Akzentfarbe "${name}". Erlaubt: ${ACCENT_COLORS.join(', ')}`);
  }
  return colors[name as AccentColor];
}

/** `:root{--accent-50:…;…}` für index.html; index.css macht daraus die Tailwind-Farbe `accent`. */
export function accentCss(name: string): string {
  const palette = accentPalette(name);
  return `:root{${SHADES.map((shade) => `--accent-${shade}:${palette[shade]}`).join(';')}}`;
}

/** Hauptton (400) als `#rrggbb` – für Icon und PNG-Hintergründe, die kein oklch kennen. */
export function accentHex(name: string): string {
  return oklchToHex(accentPalette(name)['400']);
}

/** `oklch(82.8% 0.189 84.429)` → `#rrggbb` (über OKLab und lineares sRGB, außerhalb von sRGB abgeschnitten). */
export function oklchToHex(value: string): string {
  const match = /^oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(value);
  if (!match) throw new Error(`Keine oklch-Farbe: ${value}`);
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
