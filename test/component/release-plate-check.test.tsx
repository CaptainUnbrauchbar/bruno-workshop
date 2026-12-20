// The plate check after a release (to-do `release-plate-clearance-prompt`, owner 2026-12-20): a job released while
// the plate is what its start waits for opens the plate sheet at once (the run-out prompt of the bridge first, when it
// asks one); "Later" leaves the job released, and its card and the plate card then say that it waits. Nothing here
// ever confirms the plate: that stays the person's checkbox and confirmation. The bridge's calls are replaced.
import { fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BridgeError, bridgeApi } from '../../src/client/api/bridge';
import { BridgeQueueView } from '../../src/client/components/printer/BridgeQueueView';
import { dismissToast, getToasts } from '../../src/client/lib/toast';
import type {
  BridgeJob,
  BridgeQueueOverview,
  BridgeRunoutForecast,
  PrinterSnapshot,
} from '../../src/shared/bridge';
import { IDLE, JOB, renderApp, REVISION, SETTINGS, settle, useLanguage } from './harness';

const OCCUPIED: BridgeQueueOverview['plate'] = {
  state: 'occupied',
  since: '2026-12-20T09:00:00.000Z',
  type: 'textured_plate',
  last_job_id: null,
};
const HELD: BridgeJob = JOB;
const RELEASED: BridgeJob = { ...JOB, on_hold: false };
const A3: BridgeRunoutForecast = {
  target: { kind: 'ams', unit: 0, slot: 2 },
  remaining_grams: 18,
  needed_grams: 30,
  ahead_grams: 0,
  estimated: false,
};

const overview = (job: BridgeJob, plate = OCCUPIED): BridgeQueueOverview => ({
  plate,
  decision:
    plate.state === 'clear'
      ? { action: 'wait', reason: 'nothing_released' }
      : { action: 'wait', reason: plate.state === 'unknown' ? 'plate_unknown' : 'plate_occupied' },
  jobs: [job],
});

/** The bridge: the queue as `before` until the release went through, then as `after`. */
function bridge(before: BridgeQueueOverview, after: BridgeQueueOverview) {
  let released = false;
  vi.spyOn(bridgeApi, 'queue').mockImplementation(async () => (released ? after : before));
  vi.spyOn(bridgeApi, 'camera').mockResolvedValue({ available: false });
  const release = vi.spyOn(bridgeApi, 'releaseJob').mockImplementation(async () => {
    released = true;
    return after.jobs[0]!;
  });
  const confirm = vi.spyOn(bridgeApi, 'confirmPlate');
  return { release, confirm };
}

const view = (snapshot: PrinterSnapshot = IDLE) =>
  renderApp(
    <BridgeQueueView
      settings={SETTINGS}
      revision={REVISION}
      snapshot={snapshot}
      active
      plugConfigured={false}
    />,
  );

const sheet = () => screen.getByRole('dialog');
const plateCard = () => screen.getByRole('region', { name: /Build plate|Druckplatte/ });

beforeEach(() => {
  for (const toast of getToasts()) dismissToast(toast.id);
});

describe('the plate check after a release', () => {
  it('opens the plate sheet at once when the plate is what the start waits for, and confirms nothing', async () => {
    const { release, confirm } = bridge(overview(HELD), overview(RELEASED));
    view();
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Release' }));
    await settle();

    expect(release).toHaveBeenCalledTimes(1);
    const dialog = sheet();
    expect(within(dialog).getByText('Check the plate')).toBeTruthy();
    expect(
      within(dialog).getByText(
        '“bracket.gcode.3mf” is released and starts once the plate is confirmed clear.',
      ),
    ).toBeTruthy();
    // The person's own check stays: the confirmation waits for the checkbox.
    const submit = within(dialog).getByRole('button', { name: 'Confirm plate clear' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(within(dialog).getByRole('checkbox')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Later' })).toBeTruthy();
    // No toast as well: the sheet says it.
    expect(getToasts()).toHaveLength(0);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('"Later" leaves the job released and marked: the card offers the plate check, the plate card is teal', async () => {
    const { confirm } = bridge(overview(HELD), overview(RELEASED));
    view();
    await settle();
    expect(plateCard().className).not.toContain('border-mark');
    fireEvent.click(screen.getByRole('button', { name: 'Release' }));
    await settle();
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Later' }));
    await settle();

    expect(screen.queryByRole('dialog')).toBeNull();
    const card = screen.getByRole('article', { name: 'bracket.gcode.3mf' });
    expect(within(card).getByText('Waits for the plate')).toBeTruthy();
    expect(within(card).getByText('Starts once the plate is confirmed clear.')).toBeTruthy();
    expect(plateCard().className).toContain('border-mark');

    // "Check plate" opens the plate sheet as its own button does.
    fireEvent.click(within(card).getByRole('button', { name: 'Check plate' }));
    await settle();
    expect(within(sheet()).getByText('Confirm build plate is clear')).toBeTruthy();
    expect(within(sheet()).getByText('The bridge will start “bracket.gcode.3mf” right away.')).toBeTruthy();
    expect(within(sheet()).getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(confirm).not.toHaveBeenCalled();
  });

  it('marks a job released elsewhere (the panel, another device) that waits for the plate', async () => {
    bridge(overview(RELEASED), overview(RELEASED));
    view();
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Check plate' })).toBeTruthy();
    expect(plateCard().className).toContain('border-mark');
  });

  it('opens nothing and marks nothing when the plate is clear or the printer is not ready', async () => {
    const clear = { ...OCCUPIED, state: 'clear' as const };
    bridge(overview(HELD, clear), overview(RELEASED, clear));
    view();
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Release' }));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(getToasts().map((toast) => toast.message)).toEqual([
      'Job released. The bridge starts it once the plate is clear.',
    ]);
    expect(screen.queryByRole('button', { name: 'Check plate' })).toBeNull();
  });

  it('does not open while the printer is out of sight: a confirmation would be refused', async () => {
    bridge(overview(HELD), overview(RELEASED));
    view({ ...IDLE, state: 'unknown', connection: { ...IDLE.connection, reachable: false } });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Release' }));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Check plate' })).toBeNull();
  });

  it('asks the run-out prompt first, then the plate; Cancel there releases and opens nothing', async () => {
    let released = false;
    vi.spyOn(bridgeApi, 'queue').mockImplementation(async () => overview(released ? RELEASED : HELD));
    vi.spyOn(bridgeApi, 'camera').mockResolvedValue({ available: false });
    const release = vi
      .spyOn(bridgeApi, 'releaseJob')
      .mockImplementation(async (_settings, _id, _fingerprint, options) => {
        if (options?.acknowledgeRunout !== true) {
          throw new BridgeError('http', 'A spool will probably run out.', 409, 'conflict', [], null, [A3]);
        }
        released = true;
        return RELEASED;
      });
    view();
    await settle();

    // Cancel: nothing released, no plate sheet.
    fireEvent.click(screen.getByRole('button', { name: 'Release' }));
    await settle();
    expect(within(screen.getByRole('dialog')).getByText('A spool will likely run out')).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(released).toBe(false);

    // Release anyway: released, then the plate check.
    fireEvent.click(screen.getByRole('button', { name: 'Release' }));
    await settle();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Release anyway' }));
    await settle();
    expect(release).toHaveBeenCalledTimes(3);
    expect(within(sheet()).getByText('Check the plate')).toBeTruthy();
  });

  it('speaks German', async () => {
    useLanguage('de');
    bridge(overview(HELD), overview(RELEASED));
    view();
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Freigeben' }));
    await settle();
    const dialog = sheet();
    expect(within(dialog).getByText('Platte prüfen')).toBeTruthy();
    expect(
      within(dialog).getByText(
        '„bracket.gcode.3mf“ ist freigegeben und startet, sobald die Platte als frei bestätigt ist.',
      ),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Später' }));
    await settle();
    expect(screen.getByText('Wartet auf die Platte')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Platte prüfen' })).toBeTruthy();
  });
});
