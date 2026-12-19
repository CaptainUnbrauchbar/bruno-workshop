// The printer view's controls (`app-printer-controls`): which buttons each state of the printer shows, which are
// enabled, what a press sends and what the person sees of the answer. The bridge's calls are replaced; the
// buttons are found by their roles and names, the way a person (or a screen reader) finds them.
import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BridgeError, bridgeApi } from '../../src/client/api/bridge';
import { bridgeKeys } from '../../src/client/api/bridgeQueries';
import { PrinterControls } from '../../src/client/components/printer/PrinterControls';
import { getToasts, dismissToast } from '../../src/client/lib/toast';
import type { BridgeQueueOverview, PrinterSnapshot } from '../../src/shared/bridge';
import { SPEED_LEVELS } from '../../src/shared/printer';
import {
  CATALOGS,
  IDLE,
  JOB,
  newQueryClient,
  OFFLINE,
  PAUSED,
  PRINTING,
  renderApp,
  REVISION,
  SETTINGS,
  settle,
  STALE,
  useLanguage,
} from './harness';

const controls = (snapshot: PrinterSnapshot, queryClient = newQueryClient()) =>
  renderApp(<PrinterControls snapshot={snapshot} settings={SETTINGS} revision={REVISION} />, queryClient);

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const maybeButton = (name: string | RegExp) =>
  screen.queryByRole('button', { name }) as HTMLButtonElement | null;
const toastTexts = () => getToasts().map((toast) => toast.message);

/** The calls the bridge would get; each resolves like a bridge that did what was asked. */
function bridgeTakesCommands() {
  const done = undefined as never;
  return {
    pause: vi.spyOn(bridgeApi, 'pausePrint').mockResolvedValue(done),
    resume: vi.spyOn(bridgeApi, 'resumePrint').mockResolvedValue(done),
    stop: vi.spyOn(bridgeApi, 'stopPrint').mockResolvedValue(done),
    speed: vi.spyOn(bridgeApi, 'setSpeed').mockResolvedValue(done),
    light: vi.spyOn(bridgeApi, 'setLight').mockResolvedValue(done),
    // The commands fetch printer and queue again afterwards (only the queue while the stop sheet is open).
    queue: vi.spyOn(bridgeApi, 'queue').mockResolvedValue({ jobs: [] } as unknown as BridgeQueueOverview),
  };
}

beforeEach(() => {
  for (const toast of getToasts()) dismissToast(toast.id);
});

describe('the controls of a print that runs', () => {
  it('offers pause, stop, the four speed levels and the light, all enabled, and no resume', () => {
    controls(PRINTING);
    expect(screen.getByRole('group', { name: 'Printer controls' })).toBeTruthy();
    expect(button('Pause').disabled).toBe(false);
    expect(button('Stop').disabled).toBe(false);
    expect(maybeButton('Resume')).toBeNull();
    const speed = within(screen.getByRole('group', { name: 'Speed' }));
    expect(speed.getAllByRole('button').map((b) => b.textContent)).toEqual(
      SPEED_LEVELS.map((level) => CATALOGS.en.printerControls.speed[level]),
    );
    expect(speed.getAllByRole('button').every((b) => !(b as HTMLButtonElement).disabled)).toBe(true);
    expect(screen.queryByText(/^Controls off/)).toBeNull();
  });

  it('marks the level the printer reports, and the light as pressed while it is on', () => {
    controls({ ...PRINTING, speed_level: 'sport' });
    expect(button('Sport').getAttribute('aria-pressed')).toBe('true');
    expect(button('Standard').getAttribute('aria-pressed')).toBe('false');
    expect(button('Chamber light on – switch off').getAttribute('aria-pressed')).toBe('true');
  });

  it('shows the light as off, and as unknown, with the words of what a press does', () => {
    const { unmount } = controls({ ...PRINTING, chamber_light: false });
    expect(button('Chamber light off – switch on').getAttribute('aria-pressed')).toBe('false');
    unmount();
    controls({ ...PRINTING, chamber_light: null });
    const unknown = button('Chamber light unknown – switch on');
    expect(unknown.hasAttribute('aria-pressed')).toBe(false);
    expect(unknown.disabled).toBe(false);
  });

  it('offers no speed control for a bridge that does not report the level, and no light without its field', () => {
    const { speed_level: _speed, chamber_light: _light, ...bare } = PRINTING;
    controls(bare);
    expect(button('Pause').disabled).toBe(false);
    expect(screen.queryByRole('group', { name: 'Speed' })).toBeNull();
    expect(maybeButton(/^Chamber light/)).toBeNull();
  });
});

describe('the controls of a paused print', () => {
  it('offers resume instead of pause; stop, speed and light stay', () => {
    controls(PAUSED);
    expect(button('Resume').disabled).toBe(false);
    expect(maybeButton('Pause')).toBeNull();
    expect(button('Stop').disabled).toBe(false);
    expect(button('Standard').disabled).toBe(false);
  });
});

describe('the controls without a print', () => {
  it('keeps only the chamber light for an idle printer', () => {
    controls(IDLE);
    expect(maybeButton('Pause')).toBeNull();
    expect(maybeButton('Stop')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Speed' })).toBeNull();
    expect(screen.getByText('Chamber light')).toBeTruthy();
    expect(button('Chamber light off – switch on').disabled).toBe(false);
  });

  it('is nothing at all for an idle printer that reports no light', () => {
    const { chamber_light: _light, ...bare } = IDLE;
    const { container } = controls(bare);
    expect(container.querySelector('[role="group"]')).toBeNull();
  });

  it('disables the light and says why when the bridge does not see the printer', () => {
    controls(OFFLINE);
    expect(maybeButton('Pause')).toBeNull();
    expect(button(/^Chamber light/).disabled).toBe(true);
    expect(screen.getByText('Controls off: the bridge does not see the printer right now.')).toBeTruthy();
  });
});

describe('the controls while the commands cannot be taken', () => {
  it('turns every control off for a report that is too old, and says the printer is out of sight', () => {
    controls(STALE);
    // The buttons stay where they were (nothing moves); they are only disabled.
    for (const name of ['Pause', 'Stop', 'Standard', 'Sport', /^Chamber light/]) {
      expect(button(name).disabled).toBe(true);
    }
    expect(screen.getByText('Controls off: the bridge does not see the printer right now.')).toBeTruthy();
  });

  it('turns every control off, and says so, while the bridge does not answer the snapshot', async () => {
    const queryClient = newQueryClient();
    controls(PRINTING, queryClient);
    expect(button('Pause').disabled).toBe(false);
    await act(async () => {
      await queryClient
        .fetchQuery({
          queryKey: bridgeKeys.printer(REVISION),
          queryFn: () => Promise.reject(new BridgeError('network', 'no answer')),
        })
        .catch(() => undefined);
    });
    expect(button('Pause').disabled).toBe(true);
    expect(button('Stop').disabled).toBe(true);
    expect(screen.getByText('Controls off: the bridge does not answer.')).toBeTruthy();
  });
});

describe('pressing a control', () => {
  it('pauses a print and says so; a second press in the same moment sends nothing more', async () => {
    const bridge = bridgeTakesCommands();
    controls(PRINTING);
    fireEvent.click(button('Pause'));
    fireEvent.click(button('Pause'));
    await settle();
    expect(bridge.pause).toHaveBeenCalledTimes(1);
    expect(bridge.pause).toHaveBeenCalledWith(SETTINGS);
    expect(toastTexts()).toEqual(['Print paused.']);
  });

  it('resumes a paused print', async () => {
    const bridge = bridgeTakesCommands();
    controls(PAUSED);
    fireEvent.click(button('Resume'));
    await settle();
    expect(bridge.resume).toHaveBeenCalledTimes(1);
    expect(toastTexts()).toEqual(['Print resumed.']);
  });

  it('shows the bridge’s own words when it refuses, and keeps the print as it is', async () => {
    const bridge = bridgeTakesCommands();
    bridge.pause.mockRejectedValue(new BridgeError('http', 'The printer is not printing.', 409, 'conflict'));
    controls(PRINTING);
    fireEvent.click(button('Pause'));
    await settle();
    expect(getToasts().map((toast) => [toast.tone, toast.message])).toEqual([
      ['error', 'The printer is not printing.'],
    ]);
    // The snapshot decides what the buttons show, not the press.
    expect(button('Pause').disabled).toBe(false);
  });

  it('sets another speed level, and does nothing for the level that is already set', async () => {
    const bridge = bridgeTakesCommands();
    controls(PRINTING);
    fireEvent.click(button('Standard'));
    await settle();
    expect(bridge.speed).not.toHaveBeenCalled();
    fireEvent.click(button('Ludicrous'));
    await settle();
    expect(bridge.speed).toHaveBeenCalledWith(SETTINGS, 'ludicrous');
    expect(toastTexts()).toEqual(['Speed: Ludicrous.']);
  });

  it('switches the light to the other state; an unknown light is switched on', async () => {
    const bridge = bridgeTakesCommands();
    const { unmount } = controls(PRINTING);
    fireEvent.click(button(/^Chamber light on/));
    await settle();
    expect(bridge.light).toHaveBeenLastCalledWith(SETTINGS, false);
    expect(toastTexts()).toEqual(['Chamber light off.']);
    unmount();
    controls({ ...PRINTING, chamber_light: null });
    fireEvent.click(button(/^Chamber light unknown/));
    await settle();
    expect(bridge.light).toHaveBeenLastCalledWith(SETTINGS, true);
  });

  it('sends nothing from a disabled control', async () => {
    const bridge = bridgeTakesCommands();
    controls(STALE);
    fireEvent.click(button('Pause'));
    fireEvent.click(button('Stop'));
    await settle();
    expect(bridge.pause).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the stop sheet', () => {
  const sheet = () => screen.getByRole('dialog', { name: 'Stop the print?' });

  it('asks first, names the print, and sends nothing until it is confirmed', async () => {
    const bridge = bridgeTakesCommands();
    controls(PRINTING);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(button('Stop'));
    await settle();
    expect(within(sheet()).getByText(/^“bracket” stops at once/)).toBeTruthy();
    expect(bridge.stop).not.toHaveBeenCalled();
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Cancel' }));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(bridge.stop).not.toHaveBeenCalled();
  });

  it('names a job of the bridge’s queue by its file as the queue shows it, never another job', async () => {
    const bridge = bridgeTakesCommands();
    bridge.queue.mockResolvedValue({
      jobs: [
        { ...JOB, id: 7, filename: 'bracket.gcode.3mf' },
        { ...JOB, id: 70, filename: 'other.gcode.3mf' },
      ],
    } as unknown as BridgeQueueOverview);
    controls({ ...PRINTING, job: { ...PRINTING.job!, name: 'bonzai-7-bracket-v2.gcode.3mf' } });
    fireEvent.click(button('Stop'));
    await settle();
    expect(within(sheet()).getByText(/^“bracket\.gcode\.3mf” stops at once/)).toBeTruthy();
  });

  it('falls back to the words for an unnamed print', async () => {
    bridgeTakesCommands();
    controls({ ...PRINTING, job: { ...PRINTING.job!, name: null } });
    fireEvent.click(button('Stop'));
    await settle();
    expect(
      within(sheet()).getByText(new RegExp(`^“${CATALOGS.en.printer.jobUnnamed}” stops at once`)),
    ).toBeTruthy();
  });

  it('stops the print once confirmed, closes, and says so', async () => {
    const bridge = bridgeTakesCommands();
    controls(PRINTING);
    fireEvent.click(button('Stop'));
    await settle();
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Stop print' }));
    await settle();
    expect(bridge.stop).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toastTexts()).toEqual(['Print stopped.']);
  });

  it('stays open with the bridge’s words when the stop is refused', async () => {
    const bridge = bridgeTakesCommands();
    bridge.stop.mockRejectedValue(new BridgeError('http', 'The printer did not answer.', 409, 'conflict'));
    controls(PRINTING);
    fireEvent.click(button('Stop'));
    await settle();
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Stop print' }));
    await settle();
    expect(sheet()).toBeTruthy();
    expect(getToasts().map((toast) => toast.message)).toEqual(['The printer did not answer.']);
  });

  it('closes by itself when the print ends under it, and sends nothing', async () => {
    const bridge = bridgeTakesCommands();
    const { rerenderApp } = controls(PRINTING);
    fireEvent.click(button('Stop'));
    await settle();
    expect(sheet()).toBeTruthy();
    rerenderApp(<PrinterControls snapshot={IDLE} settings={SETTINGS} revision={REVISION} />);
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(bridge.stop).not.toHaveBeenCalled();
  });
});

describe('English and German', () => {
  it.each(['en', 'de'] as const)('every text of the controls is there in %s', async (lang) => {
    bridgeTakesCommands();
    useLanguage(lang);
    const c = CATALOGS[lang].printerControls;
    const { unmount } = controls(PRINTING);
    const group = screen.getByRole('group', { name: c.label });
    expect(within(group).getByRole('button', { name: c.pause })).toBeTruthy();
    expect(within(group).getByRole('button', { name: c.stop })).toBeTruthy();
    expect(within(group).getByRole('button', { name: c.lightOn })).toBeTruthy();
    const speed = within(screen.getByRole('group', { name: c.speedLabel }));
    expect(speed.getAllByRole('button').map((b) => b.textContent)).toEqual(
      SPEED_LEVELS.map((l) => c.speed[l]),
    );
    fireEvent.click(within(group).getByRole('button', { name: c.stop }));
    await settle();
    expect(screen.getByRole('dialog', { name: c.stopTitle })).toBeTruthy();
    expect(screen.getByText(c.stopText('bracket'))).toBeTruthy();
    expect(screen.getByRole('button', { name: c.stopSubmit })).toBeTruthy();
    unmount();
    controls(PAUSED);
    expect(screen.getByRole('button', { name: c.resume })).toBeTruthy();
    unmount();
    controls(STALE);
    expect(screen.getByText(c.blocked.printer)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/undefined|\[object/);
  });
});
