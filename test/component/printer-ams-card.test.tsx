// The AMS card and the job card's state line in a DOM: what a slot shows for each state it can be in (filament,
// the active slot, empty, unknown), the marker of a slot list that is not the printer's now, the external spool, and
// both languages. The layout rules (one line, nothing moves) are in test/unit/client/printer-view-layout.test.ts.
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AmsCard } from '../../src/client/components/printer/AmsCard';
import { JobStateLine } from '../../src/client/components/printer/JobStateLine';
import type { AmsTray, AmsUnit } from '../../src/shared/bridge';
import { CATALOGS, renderApp, useLanguage } from './harness';

const tray = (slot: number, changes: Partial<AmsTray> = {}): AmsTray => ({
  slot,
  present: true,
  material: 'PLA',
  name: 'PLA Basic',
  color_hex: '#1F6FD1',
  remain_percent: 70,
  bambu_spool: true,
  in_use: false,
  ...changes,
});

const UNIT: AmsUnit = {
  id: 0,
  humidity_percent: 21,
  temperature: 27,
  firmware: null,
  trays: [
    tray(0),
    tray(1, { in_use: true, color_hex: '#D33A2C', remain_percent: 8 }),
    tray(2, { present: false, material: null, name: null, color_hex: null, remain_percent: null }),
    tray(3, { remain_percent: null }),
  ],
};

const card = (props: Partial<Parameters<typeof AmsCard>[0]> = {}) =>
  renderApp(<AmsCard unit={UNIT} unitCount={1} link={null} {...props} />);

describe('the AMS card', () => {
  it('names the unit and its climate, and lists the four slots by their names on the printer', () => {
    card();
    const region = screen.getByRole('region', { name: 'AMS' });
    expect(within(region).getByText('Humidity 21% · 27 °C')).toBeTruthy();
    const slots = within(region).getAllByRole('listitem');
    expect(slots).toHaveLength(4);
    expect(slots.map((slot) => /A[1-4]/.exec(slot.textContent ?? '')?.[0])).toEqual(['A1', 'A2', 'A3', 'A4']);
  });

  it('marks the slot that feeds, and the one that runs low', () => {
    card();
    const [first, active, empty, unknown] = screen.getAllByRole('listitem');
    expect(active?.textContent).toContain('A2 · active');
    expect(first?.textContent).not.toContain('active');
    expect(active?.className).toContain('bg-accent-soft');
    expect(within(active!).getByText(/8%/).className).toContain('text-bad');
    expect(within(first!).getByText(/70%/).className).not.toContain('text-bad');
    expect(empty?.textContent).toContain('Empty');
    expect(empty?.className).toContain('border-dashed');
    expect(unknown?.textContent).toContain('PLA Basic');
    expect(unknown?.textContent).not.toMatch(/%/);
  });

  it('says there is no AMS when the printer reports none', () => {
    card({ unit: null });
    expect(screen.getByText('No AMS reported.')).toBeTruthy();
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  it('names the units by letter when there are several', () => {
    card({ unitCount: 2 });
    expect(screen.getByRole('region', { name: 'AMS A' })).toBeTruthy();
  });

  it('shows the marker of a stale slot list as a status, and greys the slots', () => {
    const { container } = card({
      link: { slots: [], onOpen: () => undefined, stale: true },
      stale: { short: 'as of 19:05', full: 'The slot values are from 19:05.' },
    });
    const marker = screen.getByRole('status');
    expect(marker.textContent).toContain('as of 19:05');
    expect(marker.getAttribute('title')).toBe('The slot values are from 19:05.');
    expect(container.querySelector('ul')?.className).toContain('opacity-60');
  });

  it('shows no marker and no greying for a current slot list', () => {
    const { container } = card({ link: { slots: [], onOpen: () => undefined, stale: false } });
    expect(screen.queryByRole('status')).toBeNull();
    expect(container.querySelector('ul')?.className).not.toContain('opacity-60');
  });

  it('shows the external spool at the foot: not reported, or what it holds', () => {
    const { unmount } = card({ externalSpool: null });
    expect(screen.getByText('External')).toBeTruthy();
    expect(screen.getByText('not reported')).toBeTruthy();
    unmount();
    card({ externalSpool: { ...tray(254), in_use: true } as never });
    expect(screen.getByText('External · active')).toBeTruthy();
  });

  it.each(['en', 'de'] as const)('says everything in %s', (lang) => {
    useLanguage(lang);
    const p = CATALOGS[lang].printer;
    card({ externalSpool: null });
    expect(screen.getByRole('region', { name: p.ams })).toBeTruthy();
    expect(screen.getByText(`A2 · ${p.active}`, { exact: false })).toBeTruthy();
    expect(screen.getByText(p.externalNotReported)).toBeTruthy();
    expect(screen.getByText(p.external)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/undefined|\[object|NaN/);
  });
});

describe('the state line of the job card', () => {
  it('shows the state with its light, and since when', () => {
    const { container } = renderApp(
      <JobStateLine light={{ tone: 'accent', live: true }} text="Printing" since="since 16:53" />,
    );
    const led = container.querySelector('.led');
    expect(led?.className).toContain('text-accent-ink');
    expect(led?.className).toContain('led-live');
    expect(screen.getByText('Printing').getAttribute('title')).toBe('Printing');
    expect(screen.getByText('since 16:53')).toBeTruthy();
  });

  it('has no time part without a time, and no live marker for a state that does not move', () => {
    const { container } = renderApp(
      <JobStateLine light={{ tone: 'ok', live: false }} text="Idle" since={null} />,
    );
    expect(container.querySelector('.led-live')).toBeNull();
    expect(container.querySelectorAll('span.figure')).toHaveLength(0);
  });
});
