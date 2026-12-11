import { describe, expect, it } from 'vitest';
import { STOCK_LEVELS, STOCK_LEVEL_LABELS, applyDelta, isLowStock } from '../../src/shared/stock';

describe('isLowStock', () => {
  it('gezählt: bald leer, wenn der Mindestbestand erreicht ist', () => {
    expect(isLowStock(20, 20)).toBe(true);
    expect(isLowStock(19, 20)).toBe(true);
    expect(isLowStock(21, 20)).toBe(false);
  });

  it('gezählt: ohne Mindestbestand nie bald leer, auch nicht bei 0', () => {
    expect(isLowStock(0, null)).toBe(false);
  });

  it('geschätzt: nur die Stufe „Wenig“ zählt, Menge und Mindestbestand nicht', () => {
    expect(isLowStock(0, 50, 'low')).toBe(true);
    expect(isLowStock(0, 50, 'medium')).toBe(false);
    expect(isLowStock(0, 50, 'high')).toBe(false);
    expect(isLowStock(999, null, 'low')).toBe(true);
  });
});

describe('applyDelta', () => {
  it('addiert und zieht ab', () => {
    expect(applyDelta(33, -1)).toBe(32);
    expect(applyDelta(33, 10)).toBe(43);
  });

  it('wird nie negativ', () => {
    expect(applyDelta(3, -5)).toBe(0);
  });

  it('rundet Gleitkomma-Reste weg', () => {
    expect(applyDelta(0.1, 0.2)).toBe(0.3);
    expect(applyDelta(1.5, -0.7)).toBe(0.8);
  });
});

describe('Stufen', () => {
  it('haben deutsche Beschriftungen in aufsteigender Reihenfolge', () => {
    expect(STOCK_LEVELS.map((l) => STOCK_LEVEL_LABELS[l])).toEqual(['Wenig', 'Mittel', 'Viel']);
  });
});
