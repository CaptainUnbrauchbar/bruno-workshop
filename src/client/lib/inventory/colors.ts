// The quick colours offered for filament, and the test whether a stored value is one of them.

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
