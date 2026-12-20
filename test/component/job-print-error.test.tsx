// The printer's error of a failed job (to-do `job-print-error-display`, the panel's variant C in the app): on the
// queue card the code beside the state word, the printer's text as the red line and, behind "Error details", a red
// box with the code, the text and the HMS entries; on a request's page the code and the text of the bridge's notice
// in the reader's language. The bridge's calls are replaced.
import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { api } from '../../src/client/api/client';
import { MachineRecords } from '../../src/client/components/MachineRecords';
import { BridgeJobCard } from '../../src/client/components/printer/BridgeJobCard';
import type { BridgeJob } from '../../src/shared/bridge';
import type { Machine, MachineJob } from '../../src/shared/bridgeChannel';
import { JOB, renderApp, REVISION, SETTINGS, useLanguage } from './harness';

const FAILED: BridgeJob = {
  ...JOB,
  status: 'FAILED',
  queue_position: null,
  on_hold: false,
  failure_reason: 'print_failed',
  started_at: '2026-12-20T09:00:00.000Z',
  finished_at: '2026-12-20T09:40:00.000Z',
  print_error: {
    code: 50364436,
    hex: '03008014',
    message: 'The nozzle is clogged.',
    hms: [
      { code: '0300-1A00-0002-0001', message: 'The extruder is not extruding normally.' },
      { code: '0C00-0300-0003-000B', message: null },
    ],
  },
};

const noop = () => {};
const card = (job: BridgeJob) =>
  renderApp(
    <BridgeJobCard
      job={job}
      queuedCount={0}
      settings={SETTINGS}
      revision={REVISION}
      plugConfigured={false}
      busy={false}
      onRelease={noop}
      onHold={noop}
      onCancel={noop}
      onRequeue={noop}
      onDelete={noop}
      onMove={noop}
      onCheckPreflight={noop}
    />,
  );

const article = () => screen.getByRole('article', { name: 'bracket.gcode.3mf' });

describe('the failed job card', () => {
  it('shows the code beside the state word and the printer’s text as the red line; the box opens on demand', () => {
    card(FAILED);
    const box = within(article());
    expect(box.getByText('0300-8014').className).toContain('text-bad');
    expect(box.getByText('The nozzle is clogged.').className).toContain('text-bad');
    // The printer's text stands in for the bridge's reason.
    expect(box.queryByText('Print failed on printer')).toBeNull();
    expect(box.queryByRole('list', { name: 'Error from the printer' })).toBeNull();

    const toggle = box.getByRole('button', { name: 'Error details' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const details = within(box.getByRole('list', { name: 'Error from the printer' }));
    const items = details.getAllByRole('listitem').map((item) => item.textContent);
    expect(items).toEqual([
      '0300-8014The nozzle is clogged.',
      'HMS 0300-1A00-0002-0001The extruder is not extruding normally.',
      'HMS 0C00-0300-0003-000BNo text for this code',
    ]);
    fireEvent.click(toggle);
    expect(box.queryByRole('list', { name: 'Error from the printer' })).toBeNull();
  });

  it('in German: the texts of the catalog, the printer’s text as the bridge sent it', () => {
    useLanguage('de');
    card({ ...FAILED, print_error: { ...FAILED.print_error!, message: 'Die Düse ist verstopft.' } });
    const box = within(article());
    expect(box.getByText('0300-8014')).toBeTruthy();
    expect(box.getByText('Die Düse ist verstopft.')).toBeTruthy();
    fireEvent.click(box.getByRole('button', { name: 'Fehlerdetails' }));
    const details = within(box.getByRole('list', { name: 'Fehler vom Drucker' }));
    expect(details.getByText('Kein Text zu diesem Code')).toBeTruthy();
    expect(details.getByText('HMS 0300-1A00-0002-0001')).toBeTruthy();
  });

  it('without a text: the code stands alone, the red line is the bridge’s reason', () => {
    card({ ...FAILED, print_error: { ...FAILED.print_error!, message: '  ', hms: [] } });
    const box = within(article());
    expect(box.getByText('Print failed on printer')).toBeTruthy();
    fireEvent.click(box.getByRole('button', { name: 'Error details' }));
    const details = within(box.getByRole('list', { name: 'Error from the printer' }));
    expect(details.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '0300-8014No text for this code',
    ]);
  });

  it('nothing of it without an error, on an older bridge, or for a job that did not fail', () => {
    const { unmount } = card({ ...FAILED, print_error: null });
    expect(within(article()).getByText('Print failed on printer')).toBeTruthy();
    expect(within(article()).queryByRole('button', { name: 'Error details' })).toBeNull();
    unmount();
    const older = card({ ...FAILED, print_error: undefined });
    expect(within(article()).queryByText('0300-8014')).toBeNull();
    older.unmount();
    card({ ...FAILED, status: 'COMPLETED', failure_reason: null });
    expect(within(article()).queryByText('0300-8014')).toBeNull();
    expect(within(article()).queryByRole('button', { name: 'Error details' })).toBeNull();
  });
});

const MACHINE_JOB: MachineJob = {
  job_id: 41,
  filename: 'bracket.gcode.3mf',
  plate: 1,
  state: 'failed',
  failure_reason: 'print_failed',
  outcome: null,
  started_at: '2026-12-20T09:00:00.000Z',
  ended_at: '2026-12-20T09:40:00.000Z',
  print_seconds: 2400,
  energy_wh: null,
  energy_cost_eur: null,
  print_error: {
    code: 50364436,
    message: { en: 'The nozzle is clogged.', de: 'Die Düse ist verstopft.' },
  },
};
const machine = (job: MachineJob): Machine => ({
  progress: null,
  jobs: [job],
  usage: [],
  totals: { grams: 0, filament_cost_eur: null, energy_wh: null, energy_cost_eur: null },
});

describe('the request’s page: the printer’s error of a failed print', () => {
  it('shows the code and the text in the reader’s language', () => {
    vi.spyOn(api, 'bridgeReports').mockResolvedValue([]);
    const { unmount } = renderApp(<MachineRecords jobId={1} machine={machine(MACHINE_JOB)} />);
    expect(screen.getByText('0300-8014')).toBeTruthy();
    expect(screen.getByText('The nozzle is clogged.')).toBeTruthy();
    unmount();
    useLanguage('de');
    renderApp(<MachineRecords jobId={1} machine={machine(MACHINE_JOB)} />);
    expect(screen.getByText('Die Düse ist verstopft.')).toBeTruthy();
  });

  it('the text alone without a code, nothing without an error', () => {
    vi.spyOn(api, 'bridgeReports').mockResolvedValue([]);
    const noCode = { ...MACHINE_JOB, print_error: { ...MACHINE_JOB.print_error!, code: null } };
    const { unmount } = renderApp(<MachineRecords jobId={1} machine={machine(noCode)} />);
    expect(screen.getByText('The nozzle is clogged.')).toBeTruthy();
    expect(screen.queryByText('0300-8014')).toBeNull();
    unmount();
    renderApp(<MachineRecords jobId={1} machine={machine({ ...MACHINE_JOB, print_error: null })} />);
    expect(screen.queryByText('The nozzle is clogged.')).toBeNull();
    expect(screen.getByText('Print failed on printer')).toBeTruthy();
  });
});
