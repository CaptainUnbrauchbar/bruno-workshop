import { describe, expect, it } from 'vitest';
import { findQuickColor, isCustomColor } from '../../../../src/client/lib/inventory/colors';

describe('quick colours', () => {
  it('finds a preset regardless of case', () => {
    expect(findQuickColor('#d32f2f')?.name).toBe('red');
    expect(findQuickColor('#D32F2F')?.name).toBe('red');
  });

  it('treats a preset as not custom', () => {
    expect(isCustomColor('#1a1a1a')).toBe(false);
  });

  it('treats any other valid hex as custom', () => {
    expect(isCustomColor('#123456')).toBe(true);
    expect(isCustomColor('#abcdef')).toBe(true);
  });

  it('treats empty or invalid values as not custom', () => {
    expect(isCustomColor('')).toBe(false);
    expect(isCustomColor('#12')).toBe(false);
    expect(isCustomColor('red')).toBe(false);
  });
});
