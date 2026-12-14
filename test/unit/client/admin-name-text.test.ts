import { describe, expect, it } from 'vitest';
import { de } from '../../../src/client/i18n/de';
import { en } from '../../../src/client/i18n/en';

describe('filament.undecidedHint', () => {
  it('says “the admin” without a name', () => {
    expect(en.filament.undecidedHint(null)).toBe('No problem – the admin picks a suitable material.');
    expect(de.filament.undecidedHint(null)).toBe(
      'Kein Problem – der Admin sucht ein passendes Material aus.',
    );
  });

  it('uses the name of the admin in both languages', () => {
    expect(en.filament.undecidedHint('Alex')).toBe('No problem – Alex picks a suitable material.');
    expect(de.filament.undecidedHint('Alex')).toBe('Kein Problem – Alex sucht ein passendes Material aus.');
  });
});
