// The printer queue with a job whose spools a person chose (to-do `app-job-chosen-spools`, bruno-bridge PR 197): a
// spool that moved is a quiet note, a missing one blocks the job and offers the loaded ones of the same kind, one button
// each. Only a person takes one, and the job stays on hold. The bridge's calls are replaced.
import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BridgeError, bridgeApi } from '../../src/client/api/bridge';
import { BridgeQueueView } from '../../src/client/components/printer/BridgeQueueView';
import { dismissToast, getToasts } from '../../src/client/lib/toast';
import type { BridgeJob } from '../../src/shared/bridge';
import { JOB, MISSING, MOVED, TAKEN } from '../unit/client/chosenSpools';
import { IDLE, renderApp, REVISION, SETTINGS, settle, useLanguage } from './harness';

let job: BridgeJob;
const queue = vi.fn();
async function open(shown: BridgeJob, lang: 'en' | 'de' = 'en') {
  job = shown;
  useLanguage(lang);
  vi.spyOn(bridgeApi, 'camera').mockResolvedValue({ available: false });
  vi.spyOn(bridgeApi, 'queue').mockImplementation(async () => {
    queue();
    return {
      plate: {
        state: 'unknown',
        since: '2026-12-23T02:00:00.000Z',
        type: 'textured_plate',
        last_job_id: null,
      },
      decision: { action: 'wait', reason: 'plate_unknown' },
      jobs: [job],
    };
  });
  renderApp(
    <BridgeQueueView settings={SETTINGS} revision={REVISION} snapshot={IDLE} active plugConfigured={false} />,
  );
  await settle();
}
const card = () => within(screen.getByRole('article', { name: 'two-colours.gcode.3mf' }));
const chips = () =>
  within(card().getByRole('list', { name: /Filaments|Filamente/ }))
    .getAllByRole('listitem')
    .map((chip) => chip.textContent);
const toasts = () => getToasts().map(({ message }) => message);

beforeEach(() => {
  for (const toast of getToasts()) dismissToast(toast.id);
  queue.mockReset();
});

describe('a chosen spool that moved', () => {
  it('is named with its slot, and said quietly', async () => {
    await open(MOVED);
    expect(chips()).toEqual(['PLA Schwarz (F004)12 gA2', 'PLA Weiß (F005)0.6 gA1']);
    const note = card().getByText(/F004\) is in slot A2 now instead of A1/);
    expect(note.closest('ul')!.className).toContain('muted');
    expect(note.closest('ul')!.className).not.toMatch(/warn|bad/);
  });

  it('is no news for a job that has ended', async () => {
    await open({ ...MOVED, status: 'COMPLETED', on_hold: false, queue_position: null, outcome: 'good' });
    fireEvent.click(screen.getByRole('button', { name: /Ended|Finished|Past/ }));
    expect(card().queryByText(/instead of A1/)).toBeNull();
  });
});

describe('a chosen spool that is not loaded', () => {
  it.each([
    ['en', 'Take PLA Schwarz (F006) from A3', 'unmapped'],
    ['de', 'PLA Schwarz (F006) aus A3 nehmen', 'offen'],
  ] as const)(
    'leaves only its filament open and offers the loaded one (%s)',
    async (lang, label, openWord) => {
      await open(MISSING, lang);
      expect(chips()[0]).toContain(openWord);
      expect(chips()[1]).toContain('A1');
      expect(card().getByText(/F004\) is in no slot/)).toBeTruthy();
      expect(card().getByRole('button', { name: label })).toBeTruthy();
    },
  );

  it('is replaced by the one a person takes; the job shows it at once and stays on hold', async () => {
    await open(MISSING);
    let answer!: (taken: BridgeJob) => void;
    const take = vi
      .spyOn(bridgeApi, 'takeJobSpool')
      .mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const release = vi.spyOn(bridgeApi, 'releaseJob');
    const button = () => card().getByRole<HTMLButtonElement>('button', { name: /^Take/ });
    fireEvent.click(button());
    await settle();
    expect(take).toHaveBeenCalledExactlyOnceWith(SETTINGS, 7, { filamentId: 1, spoolId: 6 });
    expect(button().disabled).toBe(true);

    // The queue is read again after the answer; until then the answer itself is shown.
    vi.spyOn(bridgeApi, 'queue').mockReturnValue(new Promise(() => {}));
    await act(async () => answer(TAKEN));
    await settle();
    expect(chips()[0]).toBe('PLA Schwarz (F006)12 gA3');
    expect(card().queryByRole('button', { name: /^Take/ })).toBeNull();
    expect(toasts()).toEqual(['Spool changed. The job stays on hold.']);
    expect(release).not.toHaveBeenCalled();
  });

  it('shows why the bridge refused, and reads the queue again', async () => {
    await open(MISSING);
    vi.spyOn(bridgeApi, 'takeJobSpool').mockRejectedValue(
      new BridgeError('http', 'Spool 6 is not in the inventory.', 400, 'validation_error'),
    );
    const before = queue.mock.calls.length;
    fireEvent.click(card().getByRole('button', { name: /^Take/ }));
    await settle();
    expect(toasts()).toEqual(['Spool 6 is not in the inventory.']);
    expect(queue.mock.calls.length).toBeGreaterThan(before);
    expect(card().getByRole<HTMLButtonElement>('button', { name: /^Take/ }).disabled).toBe(false);
  });

  it('offers nothing for a job that is not on hold', async () => {
    await open({ ...MISSING, on_hold: false });
    expect(card().getByText(/F004\) is in no slot/)).toBeTruthy();
    expect(card().queryByRole('button', { name: /^Take/ })).toBeNull();
  });
});

it('looks as before with a bridge that does not know chosen spools', async () => {
  const { filaments, print_mapping, ...rest } = MOVED.preflight_result!;
  await open({
    ...JOB,
    preflight_result: {
      ...rest,
      notes: undefined,
      print_mapping,
      filaments: filaments!.map(({ filament_id, target_material, target_color_hex }) => ({
        filament_id,
        target_material,
        target_color_hex,
      })),
    },
  });
  expect(chips()).toEqual(['PLA12 gA2', 'PLA0.6 gA1']);
  expect(card().queryByRole('button', { name: /^Take/ })).toBeNull();
});
