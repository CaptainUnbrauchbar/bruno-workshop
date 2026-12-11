// Bestandsregeln, die Client (optimistische Updates) und Server gleich auslegen.

import type { StockLevel } from './schemas';

export const STOCK_LEVELS = ['low', 'medium', 'high'] as const satisfies readonly StockLevel[];

/** Anzeige der geschätzten Füllstände. */
export const STOCK_LEVEL_LABELS: Record<StockLevel, string> = {
  low: 'Wenig',
  medium: 'Mittel',
  high: 'Viel',
};

/**
 * „Bald leer“: Bei geschätztem Bestand ist es die Stufe „Wenig“, bei gezähltem Bestand ein gesetzter und
 * erreichter Mindestbestand.
 */
export function isLowStock(
  quantity: number,
  minQuantity: number | null,
  stockLevel: StockLevel | null = null,
): boolean {
  if (stockLevel !== null) return stockLevel === 'low';
  return minQuantity !== null && quantity <= minQuantity;
}

/** Neue Menge nach einer Änderung um `delta`: nie negativ, ohne Gleitkomma-Reste. */
export function applyDelta(quantity: number, delta: number): number {
  return Math.max(0, Math.round((quantity + delta) * 10_000) / 10_000);
}
