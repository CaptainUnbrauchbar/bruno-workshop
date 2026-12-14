import { describe, expect, it } from 'vitest';
import { STOCK_LEVELS, applyDelta, isLowStock } from '../../../src/shared/inventory/stock';

describe('isLowStock', () => {
  it('counted: running low when the minimum stock is reached', () => {
    expect(isLowStock(20, 20)).toBe(true);
    expect(isLowStock(19, 20)).toBe(true);
    expect(isLowStock(21, 20)).toBe(false);
  });

  it('counted: without a minimum stock never running low, not even at 0', () => {
    expect(isLowStock(0, null)).toBe(false);
  });

  it('estimated: only the level "low" counts, not quantity and minimum stock', () => {
    expect(isLowStock(0, 50, 'low')).toBe(true);
    expect(isLowStock(0, 50, 'medium')).toBe(false);
    expect(isLowStock(0, 50, 'high')).toBe(false);
    expect(isLowStock(999, null, 'low')).toBe(true);
  });
});

describe('applyDelta', () => {
  it('adds and subtracts', () => {
    expect(applyDelta(33, -1)).toBe(32);
    expect(applyDelta(33, 10)).toBe(43);
  });

  it('never becomes negative', () => {
    expect(applyDelta(3, -5)).toBe(0);
  });

  it('rounds away floating-point remainders', () => {
    expect(applyDelta(0.1, 0.2)).toBe(0.3);
    expect(applyDelta(1.5, -0.7)).toBe(0.8);
  });
});

describe('levels', () => {
  it('are in ascending order', () => {
    expect(STOCK_LEVELS).toEqual(['low', 'medium', 'high']);
  });
});
