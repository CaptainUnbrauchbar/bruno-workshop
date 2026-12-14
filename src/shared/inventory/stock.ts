// Stock rules that the client (optimistic updates) and the server interpret the same way.

import type { StockLevel } from './schemas';

export const STOCK_LEVELS = ['low', 'medium', 'high'] as const satisfies readonly StockLevel[];

/**
 * “Running low”: for an estimated stock it is the level “Low”, for a counted stock a minimum quantity that is set
 * and reached.
 */
export function isLowStock(
  quantity: number,
  minQuantity: number | null,
  stockLevel: StockLevel | null = null,
): boolean {
  if (stockLevel !== null) return stockLevel === 'low';
  return minQuantity !== null && quantity <= minQuantity;
}

/** New quantity after a change by `delta`: never negative, without floating-point residue. */
export function applyDelta(quantity: number, delta: number): number {
  return Math.max(0, Math.round((quantity + delta) * 10_000) / 10_000);
}
