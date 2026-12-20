// The page Import & restore with an export or backup of this app: the preview names the printer's records and how
// many keep their job; right after the inventory the same file goes to the records' route, whose counts the page
// shows; a failed restore of the records keeps the inventory's result and offers a retry. The API calls are replaced.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '../../src/client/api/client';
import { inventoryApi } from '../../src/client/api/inventory/client';
import { DataTransferPage } from '../../src/client/pages/inventory/DataTransferPage';
import type { BridgeRecordsImportResult } from '../../src/shared/bridgeRecords';
import type { InventoryImportResult, InventoryStatus } from '../../src/shared/inventory/schemas';
import type { JobList } from '../../src/shared/schemas';
import { renderApp, settle, useLanguage } from './harness';

const EMPTY = { locations: 0, categories: 0, items: 0 };
const STATUS: InventoryStatus = {
  counts: EMPTY,
  sequences: { ...EMPTY },
  public_base_url: null,
};
const IMPORTED: InventoryImportResult = {
  imported: { locations: 2, categories: 3, items: 4 },
  added_categories: [],
  replaced: EMPTY,
  sequences: { locations: 2, categories: 3, items: 4 },
};
const RESTORED: BridgeRecordsImportResult = {
  found: true,
  imported: { events: 3, jobs: 1, bookings: 2 },
  already_there: { events: 1, jobs: 0, bookings: 0 },
  without_request: { events: 1, jobs: 0, bookings: 1 },
};

const uuid = () => crypto.randomUUID();
/** An export of this app: job 1 is in this app too (same id and creation time), job 2 is not. */
const BACKUP = {
  exported_at: '2026-12-13T03:30:00Z',
  jobs: [
    { id: 1, created_at: '2026-12-10T09:00:00Z' },
    { id: 2, created_at: '2026-12-11T09:00:00Z' },
  ],
  inventory: { locations: [{}, {}], categories: [{}, {}, {}], items: [{}, {}, {}, {}] },
  bridge: {
    events: [
      { id: uuid(), request_id: 1 },
      { id: uuid(), request_id: 2 },
      { id: uuid(), request_id: null },
      { id: uuid(), request_id: 1 },
    ],
    jobs: [{ request_id: 1, job_id: 7 }],
    bookings: [
      { id: uuid(), request_id: 1 },
      { id: uuid(), request_id: 2 },
    ],
  },
};
const JOBS = { jobs: [{ id: 1, created_at: '2026-12-10T09:00:00Z' }] } as unknown as JobList;

function mockApi() {
  vi.spyOn(inventoryApi, 'status').mockResolvedValue(STATUS);
  vi.spyOn(api, 'allJobs').mockResolvedValue(JOBS);
  const importFile = vi.spyOn(inventoryApi, 'importFile').mockResolvedValue(IMPORTED);
  const restore = vi.spyOn(api, 'restoreBridgeRecords').mockResolvedValue(RESTORED);
  return { importFile, restore };
}

async function choose(content: unknown) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File([JSON.stringify(content)], 'backup.json', { type: 'application/json' });
  fireEvent.change(input, { target: { files: [file] } });
  await settle();
}

async function start(label = 'Import') {
  fireEvent.click(screen.getByRole('button', { name: label }));
  await settle();
}

describe('restoring the printer’s records with the import', () => {
  it('previews the records and how many keep their job', async () => {
    mockApi();
    renderApp(<DataTransferPage />);
    await settle();
    await choose(BACKUP);

    expect(screen.getByText('4 events, 1 print, 2 bookings')).toBeTruthy();
    // Of the 6 records that name a job, those of job 1 keep it; job 2 is not in this app.
    expect(screen.getByText('2 events, 1 print, 1 booking')).toBeTruthy();
    expect(screen.getByText(/^Their job is not in this app: 1 event, 1 booking\./)).toBeTruthy();
    expect(screen.getByText(/^Then the printer’s records are added/)).toBeTruthy();
  });

  it('restores them with the same file after the inventory and shows the counts', async () => {
    const { importFile, restore } = mockApi();
    renderApp(<DataTransferPage />);
    await settle();
    await choose(BACKUP);
    await start();

    expect(importFile).toHaveBeenCalledWith(BACKUP, false);
    await waitFor(() => expect(restore).toHaveBeenCalledTimes(1));
    expect(restore.mock.calls[0]?.[0]).toEqual(BACKUP);
    expect(importFile.mock.invocationCallOrder[0]).toBeLessThan(restore.mock.invocationCallOrder[0] ?? 0);

    await screen.findByText('Printer records restored');
    expect(screen.getByText('Added: 3 events, 1 print, 2 bookings.')).toBeTruthy();
    expect(screen.getByText('Already in this app, left as they were: 1 event.')).toBeTruthy();
    expect(screen.getByText(/^Their job is not in this app: 1 event, 1 booking –/)).toBeTruthy();
  });

  it('in German too', async () => {
    useLanguage('de');
    mockApi();
    renderApp(<DataTransferPage />);
    await settle();
    await choose(BACKUP);
    expect(screen.getByText('Aufzeichnungen des Druckers')).toBeTruthy();
    await start('Importieren');
    await screen.findByText('Aufzeichnungen des Druckers wiederhergestellt');
    expect(screen.getByText('Hinzugefügt: 3 Ereignisse, 1 Druck, 2 Buchungen.')).toBeTruthy();
  });

  it('a failed restore keeps the inventory’s result and can be tried again', async () => {
    const { importFile, restore } = mockApi();
    restore.mockRejectedValueOnce(new ApiError('Server error', 500, 'internal', []));
    renderApp(<DataTransferPage />);
    await settle();
    await choose(BACKUP);
    await start();

    await screen.findByText('The printer’s records could not be restored');
    expect(screen.getByText('Import finished')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('Printer records restored');
    expect(restore).toHaveBeenCalledTimes(2);
    expect(restore.mock.calls[1]?.[0]).toEqual(BACKUP);
    // The retry sends only the records again, never the inventory.
    expect(importFile).toHaveBeenCalledTimes(1);
  });

  it('without a connection it can be tried again too', async () => {
    const { restore } = mockApi();
    restore.mockRejectedValueOnce(new ApiError('No connection', 0, 'network', []));
    renderApp(<DataTransferPage />);
    await settle();
    await choose(BACKUP);
    await start();
    await screen.findByText('The printer’s records could not be restored');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('a refusal of the Worker (4xx) names the problems and offers no retry', async () => {
    const { restore } = mockApi();
    restore.mockRejectedValueOnce(
      new ApiError('Invalid input', 400, 'validation', [
        { path: 'bridge.events.0.result', message: 'Invalid option' },
      ]),
    );
    renderApp(<DataTransferPage />);
    await settle();
    await choose(BACKUP);
    await start();
    await screen.findByText('The printer’s records could not be restored');
    expect(screen.getByText('Invalid option')).toBeTruthy();
    expect(screen.getByText(/^The printer’s records of this file cannot be restored\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(restore).toHaveBeenCalledOnce();
  });

  it('locks the page while the records are restored', async () => {
    const { restore } = mockApi();
    let finish: (result: BridgeRecordsImportResult) => void = () => undefined;
    restore.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    renderApp(<DataTransferPage />);
    await settle();
    await choose(BACKUP);
    await start();
    await screen.findByText('Restoring the printer’s records …');
    const chooser = screen.getByRole('button', { name: 'Choose file' }) as HTMLButtonElement;
    expect(chooser.disabled).toBe(true);
    finish(RESTORED);
    await screen.findByText('Printer records restored');
    expect(chooser.disabled).toBe(false);
  });

  it('a file without records, or with empty ones, imports the inventory only', async () => {
    const { importFile, restore } = mockApi();
    renderApp(<DataTransferPage />);
    await settle();
    await choose({ ...BACKUP, bridge: undefined });
    expect(screen.queryByText(/^Then the printer’s records are added/)).toBeNull();
    await start();
    expect(importFile).toHaveBeenCalledTimes(1);

    await choose({ ...BACKUP, bridge: { events: [], jobs: [], bookings: [] } });
    await start();
    expect(importFile).toHaveBeenCalledTimes(2);
    expect(restore).not.toHaveBeenCalled();
    expect(screen.queryByText('Printer records restored')).toBeNull();
  });

  it('the export of the former inventory app has no records row; damaged records are skipped with a note', async () => {
    const { restore } = mockApi();
    renderApp(<DataTransferPage />);
    await settle();
    await choose({ locations: [], categories: [], items: [{}] });
    expect(screen.queryByText('Printer records')).toBeNull();

    await choose({ ...BACKUP, bridge: { events: 'x' } });
    expect(screen.getByText(/^The printer’s records in this file cannot be read/)).toBeTruthy();
    await start();
    expect(restore).not.toHaveBeenCalled();
  });
});
