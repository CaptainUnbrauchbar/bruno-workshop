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

describe('activity.messageTo', () => {
  it('reads right for both partners of a thread, in the accusative in German', () => {
    expect(en.activity.messageTo(en.activity.admin)).toBe('Message to the admin');
    expect(de.activity.messageTo(de.activity.admin)).toBe('Nachricht an den Admin');
    expect(de.activity.messageTo('Lea')).toBe('Nachricht an Lea');
  });
});
