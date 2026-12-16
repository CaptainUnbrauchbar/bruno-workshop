import { describe, expect, it } from 'vitest';
import { de } from '../../../src/client/i18n/de';
import { en } from '../../../src/client/i18n/en';

describe('filament.undecidedHint', () => {
  it('says “the admin” without a name', () => {
    expect(en.filament.undecidedHint(null)).toBe('The admin picks a suitable material.');
    expect(de.filament.undecidedHint(null)).toBe('Der Admin sucht ein passendes Material aus.');
  });

  it('uses the name of the admin in both languages', () => {
    expect(en.filament.undecidedHint('Alex')).toBe('Alex picks a suitable material.');
    expect(de.filament.undecidedHint('Alex')).toBe('Alex sucht ein passendes Material aus.');
  });
});
