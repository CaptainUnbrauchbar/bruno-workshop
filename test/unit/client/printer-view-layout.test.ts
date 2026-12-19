// The printer view must not move under a finger (`app-printer-view-jumps`): a stale slot list shows a short marker in
// the AMS card's head instead of a line above the slots, and a long stage stays on the job card's one state line.
// Rendered to static markup in Node (no DOM): what is checked is where things stand, not how they look.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AmsCard, type SlotLink } from '../../../src/client/components/printer/AmsCard';
import { JobStateLine } from '../../../src/client/components/printer/JobStateLine';
import { i18n } from '../../../src/client/i18n';
import { staleSlotsMarker, staleSlotsText } from '../../../src/client/lib/slots';
import type { AmsUnit, BridgeSlot } from '../../../src/shared/bridge';
import { formatClock } from '../../../src/shared/format';
import { DE, EN } from './messages';

const AS_OF = '2026-12-18T18:42:00.000Z';
const COLORS = ['#E8E8E8', '#1F6FD1', '#D33A2C', '#2B2B2B'];

const UNIT: AmsUnit = {
  id: 0,
  humidity_percent: 21,
  temperature: 27,
  firmware: null,
  trays: COLORS.map((color_hex, slot) => ({
    slot,
    present: true,
    material: 'PLA',
    name: 'PLA Basic',
    color_hex,
    remain_percent: 70,
    bambu_spool: true,
    in_use: slot === 1,
  })),
};

const SLOTS: BridgeSlot[] = UNIT.trays.map((tray) => ({
  ams_id: 0,
  tray_id: tray.slot,
  external: false,
  present: true,
  state: 11,
  in_use: tray.in_use,
  reported: null,
  assignment: null,
  spool: null,
  unknown_bambu_spool: false,
}));

function amsCard(stale: boolean): string {
  const marker = stale
    ? staleSlotsMarker({ fresh: false, stale_since: AS_OF, stale_reason: 'awaiting_slots' }, DE)
    : null;
  const link: SlotLink = { slots: SLOTS, onOpen: () => undefined, stale };
  // The slot lines may link to the inventory: in a router.
  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(AmsCard, { unit: UNIT, unitCount: 1, link, stale: marker }),
    ),
  );
}

beforeAll(() => i18n.use('de', DE));
afterAll(() => i18n.use('en', EN));

describe('the marker of a stale slot list', () => {
  it('is a short "as of" with the time, and the full line beside it', () => {
    const freshness = { fresh: false, stale_since: AS_OF, stale_reason: 'printer_silent' };
    const time = formatClock(AS_OF);
    expect(staleSlotsMarker(freshness, DE)).toEqual({
      short: `Stand ${time}`,
      full: staleSlotsText(freshness, DE),
    });
    expect(staleSlotsMarker(freshness, EN)?.short).toBe(`as of ${time}`);
  });

  it('says "not current" without a time, and is nothing while the list is fresh', () => {
    const freshness = { fresh: false, stale_since: null, stale_reason: 'no_report' };
    expect(staleSlotsMarker(freshness, DE)?.short).toBe('nicht aktuell');
    expect(staleSlotsMarker(freshness, EN)?.short).toBe('not current');
    expect(staleSlotsMarker({ fresh: true }, DE)).toBeNull();
    expect(staleSlotsMarker(undefined, DE)).toBeNull();
  });
});

describe('the AMS card with a stale slot list', () => {
  it('puts the marker into the head and leaves everything below it as it was', () => {
    const fresh = amsCard(false);
    const stale = amsCard(true);
    const head = (markup: string) => markup.slice(0, markup.indexOf('<ul'));
    const below = (markup: string) => markup.slice(markup.indexOf('<ul'));
    // The slots and the rest of the card: the same elements (the greying is a class of the list, no new row).
    expect(below(stale).replace(' opacity-60', '')).toBe(below(fresh));
    // The head carries the short marker, the full line for its title and screen readers; no line of its own.
    const marker = staleSlotsMarker({ fresh: false, stale_since: AS_OF, stale_reason: 'awaiting_slots' }, DE);
    expect(head(stale)).toContain(marker?.short);
    expect(head(stale)).toContain('role="status"');
    expect(head(stale)).not.toMatch(/<p[\s>]/);
    expect(head(fresh)).not.toContain('role="status"');
  });

  it('keeps the head on one line: no wrap, the climate is cut instead', () => {
    const markup = amsCard(true);
    const head = markup.slice(markup.indexOf('<div'), markup.indexOf('<h2'));
    expect(head).not.toContain('flex-wrap');
    expect(markup).toMatch(/class="[^"]*\btruncate\b[^"]*">Feuchte/);
  });
});

describe('the state line of the job card', () => {
  it('stays one line with a long stage: the stage is cut (its words in the title), the time keeps its place', () => {
    const text = 'Warte auf die Temperatur des Druckbetts, bevor der Druck beginnt';
    const markup = renderToStaticMarkup(
      createElement(JobStateLine, { light: { tone: 'accent', live: true }, text, since: 'seit 16:53' }),
    );
    expect(markup).toContain('flex-nowrap');
    expect(markup).toContain(`<span class="truncate" title="${text}">${text}</span>`);
    expect(markup).toMatch(/class="[^"]*\bshrink-0\b[^"]*\bwhitespace-nowrap\b[^"]*">seit 16:53/);
  });
});
