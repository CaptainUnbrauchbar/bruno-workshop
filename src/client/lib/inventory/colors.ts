// The quick colours offered for filament, the test whether a stored value is one of them, and the colour
// arithmetic of the slider picker (hex ↔ HSL).

export const QUICK_COLORS = [
  { name: 'black', hex: '#1A1A1A' },
  { name: 'white', hex: '#F5F5F5' },
  { name: 'grey', hex: '#9E9E9E' },
  { name: 'natural', hex: '#EFE6D2' },
  { name: 'red', hex: '#D32F2F' },
  { name: 'orange', hex: '#F57C00' },
  { name: 'yellow', hex: '#FBC02D' },
  { name: 'green', hex: '#388E3C' },
  { name: 'blue', hex: '#1976D2' },
  { name: 'purple', hex: '#7B1FA2' },
  { name: 'brown', hex: '#6D4C41' },
] as const;

export type QuickColorName = (typeof QUICK_COLORS)[number]['name'];

/** The quick colour with this hex value (case-insensitive), if any. */
export function findQuickColor(value: string) {
  const hex = value.trim().toUpperCase();
  return QUICK_COLORS.find((color) => color.hex === hex);
}

/** A valid hex colour that is not one of the quick colours: it belongs to the "own colour" circle. */
export function isCustomColor(value: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(value.trim()) && findQuickColor(value) === undefined;
}

/** A colour as hue (0–360°), saturation and lightness (0–100 %), the three sliders of the colour picker. */
export interface Hsl {
  h: number;
  s: number;
  l: number;
}

/** Where the sliders start when there is no valid colour yet: a medium blue. */
export const DEFAULT_HSL: Hsl = { h: 210, s: 70, l: 50 };

/** `#RRGGBB` → HSL, unrounded, so that converting back gives the same hex. Invalid input gives DEFAULT_HSL. */
export function hexToHsl(value: string): Hsl {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value.trim());
  if (!match) return { ...DEFAULT_HSL };
  const [r, g, b] = match.slice(1).map((part) => parseInt(part, 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l: l * 100 };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: s * 100, l: l * 100 };
}

/** HSL → `#RRGGBB` in capitals (the form the quick colours use). */
export function hslToHex({ h, s, l }: Hsl): string {
  const sat = Math.min(100, Math.max(0, s)) / 100;
  const light = Math.min(100, Math.max(0, l)) / 100;
  const a = sat * Math.min(light, 1 - light);
  const channel = (n: number) => {
    const k = (n + ((h % 360) + 360) / 30) % 12;
    const value = light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`.toUpperCase();
}

/**
 * CSS gradients for the tracks of the three sliders. The hue track is always the full colour wheel; saturation
 * and lightness show what moving that slider does to the current colour.
 */
export function sliderTracks({ h, s, l }: Hsl): Record<keyof Hsl, string> {
  const hue = Math.round(h);
  const sat = Math.round(s);
  const light = Math.round(l);
  const wheel = [0, 60, 120, 180, 240, 300, 360].map((deg) => `hsl(${deg} 100% 50%)`).join(', ');
  return {
    h: `linear-gradient(to right, ${wheel})`,
    s: `linear-gradient(to right, hsl(${hue} 0% ${light}%), hsl(${hue} 100% ${light}%))`,
    l: `linear-gradient(to right, hsl(${hue} ${sat}% 0%), hsl(${hue} ${sat}% 50%), hsl(${hue} ${sat}% 100%))`,
  };
}
