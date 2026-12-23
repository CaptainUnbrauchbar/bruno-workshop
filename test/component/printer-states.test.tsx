// The states the printer view mirrors from the bridge and its touch panel: the phase of a print with the stage beside
// it (owner's variant C: "almost done" after the last layer, a hatched bar instead of figures that mean nothing), a
// print paused with the bridge's own text of the error, a drying AMS unit (AP-46), a slot whose spool the AMS reads,
// and spools that are the bridge's copy. Both languages. The bridge's calls are replaced; nothing touches the network.
import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bridgeApi } from '../../src/client/api/bridge';
import { AmsCard } from '../../src/client/components/printer/AmsCard';
import { JobStateLine } from '../../src/client/components/printer/JobStateLine';
import { PrinterView } from '../../src/client/components/printer/PrinterView';
import type { AmsUnit, BridgeSlot, PrinterSnapshot } from '../../src/shared/bridge';
import { formatClock } from '../../src/shared/format';
import { CATALOGS, PRINTING, renderApp, REVISION, SETTINGS, settle, useLanguage } from './harness';

vi.mock('../../src/client/components/printer/cameraPlayer', () => ({
  createCameraPlayer: async () => ({ open: () => undefined, close: () => undefined }),
}));

beforeEach(() => {
  vi.spyOn(bridgeApi, 'camera').mockResolvedValue({ available: false });
});

const FINISHING: PrinterSnapshot = {
  ...PRINTING,
  job: { ...PRINTING.job!, progress_percent: 64, layer_current: 120, layer_total: 120, remaining_minutes: 0 },
  stage: {
    code: 66,
    name: 'purifying_chamber_air',
    label: 'Purifying the chamber air',
    phase: 'finishing',
    phase_label: 'Almost done',
  },
};

const view = (snapshot: PrinterSnapshot) =>
  renderApp(<PrinterView snapshot={snapshot} settings={SETTINGS} revision={REVISION} />);

const jobCard = () => screen.getByRole('region', { name: /bracket/ });

describe('the phase of a print on the job card', () => {
  it('says "almost done" with the stage beside it, and no percentage or time left while it finishes', async () => {
    const { container } = view(FINISHING);
    await settle();
    const card = jobCard();
    expect(card.querySelector('.led')?.textContent).toBe('Almost done');
    expect(within(card).getByText('Purifying the chamber air')).toBeTruthy();
    expect(within(card).getByText('Layers done')).toBeTruthy();
    expect(card.textContent).not.toContain('64');
    const bar = within(card).getByRole('progressbar');
    expect(bar.className).toContain('layer-bar-activity');
    expect(bar.getAttribute('aria-valuenow')).toBeNull();
    expect(bar.getAttribute('aria-valuetext')).toBe('Almost done');
    expect(container.textContent).not.toMatch(/undefined|\[object|NaN/);
  });

  it('in German: "Fast fertig · Kammerluft wird gereinigt"', async () => {
    useLanguage('de');
    view(FINISHING);
    await settle();
    const card = jobCard();
    expect(card.querySelector('.led')?.textContent).toBe('Fast fertig');
    expect(within(card).getByText('Kammerluft wird gereinigt')).toBeTruthy();
    expect(within(card).getByText('Schichten fertig')).toBeTruthy();
  });

  it('while it prepares: the stage beside the phase, a hatched bar, no figures', async () => {
    view({
      ...PRINTING,
      state: 'preparing',
      job: { ...PRINTING.job!, progress_percent: 0 },
      stage: { code: 7, name: 'heating_hotend', label: 'x', phase: 'preparing', phase_label: 'x' },
    });
    await settle();
    const card = jobCard();
    expect(card.querySelector('.led')?.textContent).toBe('Preparing');
    expect(within(card).getByText('Heating the nozzle')).toBeTruthy();
    expect(within(card).getByRole('progressbar').className).toContain('layer-bar-activity');
    expect(within(card).getByRole('img', { name: 'Progress: unknown' })).toBeTruthy();
  });

  it('while it prints: the percentage and the bar as before', async () => {
    view({
      ...PRINTING,
      stage: { code: 0, name: 'printing', label: 'x', phase: 'printing', phase_label: 'x' },
    });
    await settle();
    const card = jobCard();
    expect(card.querySelector('.led')?.textContent).toBe('Printing');
    expect(within(card).getByRole('img', { name: 'Progress: 64%' })).toBeTruthy();
    const bar = within(card).getByRole('progressbar');
    expect(bar.className).not.toContain('layer-bar-activity');
    expect(bar.getAttribute('aria-valuenow')).toBe('64');
  });
});

describe('a print paused with a printer warning', () => {
  it('says what the bridge says the code means, the code beside it', async () => {
    view({
      ...PRINTING,
      state: 'paused',
      print_error: 50_348_044,
      print_error_message: 'The print was stopped.',
    });
    await settle();
    const notice = within(jobCard()).getByRole('status');
    expect(notice.textContent).toContain('The print was stopped.');
    expect(notice.textContent).toContain('0300-400C');
    expect(notice.textContent).not.toContain(CATALOGS.en.printer.warning.other);
  });

  it('spaghetti: named in two words, what to do, and the code', async () => {
    view({
      ...PRINTING,
      state: 'paused',
      print_error: 50_364_419,
      print_error_message: 'A long text of the printer.',
    });
    await settle();
    const notice = within(jobCard()).getByRole('status');
    expect(within(notice).getByText('Spaghetti detected')).toBeTruthy();
    expect(notice.textContent).toContain(CATALOGS.en.printer.warning.spaghettiHint);
    expect(notice.textContent).toContain('0300-8003');
    expect(notice.textContent).not.toContain('A long text');
  });

  it('the generic line only when the bridge has no text', async () => {
    view({ ...PRINTING, state: 'paused', print_error: 50_348_044, print_error_message: null });
    await settle();
    expect(within(jobCard()).getByRole('status').textContent).toContain(CATALOGS.en.printer.warning.other);
  });
});

describe('the state line with a stage beside it', () => {
  it('keeps the stage outside the brackets, cut on one line with its words in the title', () => {
    const { container } = renderApp(
      <JobStateLine
        light={{ tone: 'accent', live: true }}
        text="Almost done"
        detail="Purifying the chamber air"
        since="since 16:53"
      />,
    );
    expect(container.querySelector('.led')?.textContent).toBe('Almost done');
    const detail = screen.getByText('Purifying the chamber air');
    expect(detail.closest('.led')).toBeNull();
    expect(detail.className).toContain('truncate');
    expect(detail.getAttribute('title')).toBe('Purifying the chamber air');
  });
});

// --- The AMS -------------------------------------------------------------------------------------------------

const UNIT: AmsUnit = {
  id: 0,
  humidity_percent: 18,
  temperature: 59.2,
  firmware: null,
  drying: {
    active: true,
    filament: 'PETG',
    temperature_c: 65,
    duration_hours: 12,
    remaining_minutes: 685,
    reason_codes: [6],
  },
  trays: [0, 1, 2, 3].map((slot) => ({
    slot,
    present: true,
    material: 'PETG',
    name: 'PETG HF',
    color_hex: '#1F6FD1',
    remain_percent: 70,
    bambu_spool: true,
    in_use: false,
  })),
};

const amsCard = (props: Partial<Parameters<typeof AmsCard>[0]> = {}) =>
  renderApp(<AmsCard unit={UNIT} unitCount={1} link={null} {...props} />);

describe('a drying AMS unit', () => {
  it('gets the mark border, [drying] beside its title, and the run under the head instead of its temperature', () => {
    amsCard();
    const region = screen.getByRole('region', { name: 'AMS' });
    expect(region.className).toContain('inset-ring-mark');
    const led = region.querySelector('.led');
    expect(led?.textContent).toBe('Drying');
    expect(led?.className).toContain('led-live');
    expect(within(region).getByText('PETG 65 °C · 11 h 25 min left')).toBeTruthy();
    expect(within(region).getByText('Humidity 18%')).toBeTruthy();
    expect(region.textContent).not.toContain('59');
  });

  it('in German: [trocknet], "noch …"', () => {
    useLanguage('de');
    amsCard();
    const region = screen.getByRole('region', { name: 'AMS' });
    expect(region.querySelector('.led')?.textContent).toBe('Trocknet');
    expect(within(region).getByText('PETG 65 °C · noch 11 h 25 min')).toBeTruthy();
  });

  it('a unit that does not dry: no border, no state, its temperature', () => {
    amsCard({ unit: { ...UNIT, drying: { ...UNIT.drying!, active: false, remaining_minutes: 0 } } });
    const region = screen.getByRole('region', { name: 'AMS' });
    expect(region.className).not.toContain('inset-ring-mark');
    expect(region.querySelector('.led')).toBeNull();
    expect(within(region).getByText('Humidity 18% · 59 °C')).toBeTruthy();
  });
});

describe('a slot whose spool the AMS reads', () => {
  it('says [reading] and nothing of the filament it reported before', () => {
    const unit = {
      ...UNIT,
      drying: null,
      trays: UNIT.trays.map((tray) => (tray.slot === 1 ? { ...tray, reading: true as const } : tray)),
    };
    amsCard({ unit });
    const [first, reading] = screen.getAllByRole('listitem');
    expect(reading?.querySelector('.led')?.textContent).toBe('Reading');
    expect(reading?.querySelector('.led')?.className).toContain('led-live');
    expect(reading?.textContent).toContain('AMS reads the spool');
    expect(reading?.textContent).not.toContain('PETG');
    expect(first?.textContent).toContain('PETG HF');
    expect(first?.querySelector('.led')).toBeNull();
  });

  it('in German', () => {
    useLanguage('de');
    amsCard({ unit: { ...UNIT, drying: null, trays: [{ ...UNIT.trays[0]!, reading: true }] } });
    const tile = screen.getByRole('listitem');
    expect(tile.querySelector('.led')?.textContent).toBe('Liest');
    expect(tile.textContent).toContain('AMS liest die Spule');
  });
});

describe('spools that are the bridge’s copy', () => {
  const AS_OF = '2026-12-20T09:05:00.000Z';
  const slots: BridgeSlot[] = UNIT.trays.map((tray) => ({
    ams_id: 0,
    tray_id: tray.slot,
    external: false,
    present: true,
    state: 11,
    in_use: false,
    reported: null,
    assignment: { spool_id: 10 + tray.slot, source: 'manual', assigned_at: AS_OF, cali_idx: null },
    spool: null,
    unknown_bambu_spool: false,
  }));

  it('the view marks them in the AMS head, and greys nothing', async () => {
    const time = formatClock(AS_OF);
    renderApp(
      <PrinterView
        snapshot={{ ...PRINTING, ams: [{ ...UNIT, drying: null }] }}
        settings={SETTINGS}
        revision={REVISION}
        slotControl={{
          slots,
          error: null,
          freshness: { fresh: true, spools_stale: true, spools_synced_at: AS_OF },
        }}
      />,
    );
    await settle();
    const region = screen.getByRole('region', { name: 'AMS' });
    const marker = within(region).getByRole('status');
    expect(marker.textContent).toContain(`spools as of ${time}`);
    expect(marker.getAttribute('title')).toBe(
      `The bridge cannot reach the app: the spools in the slots are from its copy as of ${time}.`,
    );
    expect(region.querySelector('ul')?.className).not.toContain('opacity-60');
  });

  it('a stale slot list keeps its own marker: never both', async () => {
    renderApp(
      <PrinterView
        snapshot={{ ...PRINTING, ams: [{ ...UNIT, drying: null }] }}
        settings={SETTINGS}
        revision={REVISION}
        slotControl={{
          slots,
          error: null,
          freshness: {
            fresh: false,
            stale_since: AS_OF,
            stale_reason: 'printer_silent',
            spools_stale: true,
            spools_synced_at: AS_OF,
          },
        }}
      />,
    );
    await settle();
    const region = screen.getByRole('region', { name: 'AMS' });
    const markers = within(region).getAllByRole('status');
    expect(markers).toHaveLength(1);
    expect(markers[0]?.textContent).not.toContain('spools');
  });
});

describe('the camera checks in the details', () => {
  const CHECKS = {
    spaghetti_detector: true,
    print_halt: true,
    halt_print_sensitivity: 'medium',
    printing_monitor: true,
    first_layer_inspector: true,
    buildplate_marker_detector: true,
  };
  const details = (name: string) => screen.getByRole('region', { name });
  const ALL_ON =
    'Kameraprüfungen' + 'Spaghetti an · Pause an (mittel) · Überwachung an · Erste Schicht an · Platte an';

  it('one line of facts while all are on, without a warning', async () => {
    useLanguage('de');
    view({ ...PRINTING, camera_checks: CHECKS });
    await settle();
    const card = details('Platte und Drucker');
    expect(card.textContent).toContain(ALL_ON);
    expect(card.querySelector('dl .text-warn')).toBeNull();
  });

  it('says calmly what to do when the pause on spaghetti is off', async () => {
    useLanguage('de');
    view({ ...PRINTING, camera_checks: { ...CHECKS, print_halt: false } });
    await settle();
    const card = details('Platte und Drucker');
    expect(within(card).getByText('Pause aus').className).toContain('text-warn');
    expect(
      within(card).getByText(
        'Der Drucker pausiert bei Spaghetti nicht von selbst: am Druckerbildschirm einschalten.',
      ),
    ).toBeTruthy();
    // No alarm: nothing is announced or opened for a setting.
    expect(within(card).queryByRole('alert')).toBeNull();
  });

  it('has no row with an older bridge', async () => {
    view(PRINTING);
    await settle();
    expect(within(details('Plate and printer')).queryByText('Camera checks')).toBeNull();
  });
});
