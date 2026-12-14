import { describe, expect, it } from 'vitest';
import {
  formatPrice,
  pricePerKg,
  roundPrice,
  stockValue,
  type PricedItem,
} from '../../../src/shared/inventory/price';

const part = (overrides: Partial<PricedItem> = {}): PricedItem => ({
  item_type: 'part',
  price: 0.12,
  quantity: 180,
  stock_level: null,
  attributes: {},
  ...overrides,
});

const spool = (overrides: Partial<PricedItem> = {}): PricedItem => ({
  item_type: 'filament',
  price: 24.99,
  quantity: 500,
  stock_level: null,
  attributes: { nenngewicht_g: 1000 },
  ...overrides,
});

// Intl puts a non-breaking space before the euro sign.
const plain = (text: string) => text.replace(/ /g, ' ');

describe('formatPrice', () => {
  it('euro in the format of the language, 2 to 4 decimal places', () => {
    expect(plain(formatPrice(24.99, 'de'))).toBe('24,99 €');
    expect(plain(formatPrice(25, 'de'))).toBe('25,00 €');
    expect(plain(formatPrice(0.012, 'de'))).toBe('0,012 €');
    expect(plain(formatPrice(1234.5, 'de'))).toBe('1.234,50 €');
    expect(formatPrice(1234.5, 'en')).toBe('€1,234.50');
  });
});

describe('roundPrice', () => {
  it('rounds to 4 decimal places', () => {
    expect(roundPrice(0.123456)).toBe(0.1235);
    expect(roundPrice(0.1 + 0.2)).toBe(0.3);
  });
});

describe('pricePerKg', () => {
  it('converts spools of 750 or 800 g to 1 kg', () => {
    expect(pricePerKg(24.99, 1000)).toBe(24.99);
    expect(pricePerKg(19.99, 750)).toBe(26.65);
    expect(pricePerKg(20, 800)).toBe(25);
  });

  it('no result without a price or nominal weight', () => {
    expect(pricePerKg(null, 1000)).toBeNull();
    expect(pricePerKg(20, undefined)).toBeNull();
    expect(pricePerKg(20, 0)).toBeNull();
  });
});

describe('stockValue', () => {
  it('component counted: price × quantity, rounded to cents', () => {
    expect(stockValue(part())).toBe(21.6);
    expect(stockValue(part({ price: 0.013, quantity: 7 }))).toBe(0.09);
  });

  it('component estimated or without a price: no value', () => {
    expect(stockValue(part({ stock_level: 'medium' }))).toBeNull();
    expect(stockValue(part({ price: null }))).toBeNull();
  });

  it('filament: share of the spool by remaining weight', () => {
    expect(stockValue(spool())).toBe(12.5);
    expect(stockValue(spool({ price: 18, quantity: 375, attributes: { nenngewicht_g: 750 } }))).toBe(9);
    // A nominal weight as text (free input) counts too.
    expect(stockValue(spool({ attributes: { nenngewicht_g: '1000' } }))).toBe(12.5);
  });

  it('filament without a nominal weight: no value', () => {
    expect(stockValue(spool({ attributes: {} }))).toBeNull();
  });
});
