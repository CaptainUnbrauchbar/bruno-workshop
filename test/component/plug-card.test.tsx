// The printer's smart plug card (AP-44) and the "printer off" panel that stands in the camera's place: what each
// state of the plug shows, what the switch is allowed to do (warnings are hints, never a lock), and the holds that
// switch it (2 s; 10 s as the emergency stop while the printer prints). The bridge's calls are replaced; the timers
// are faked, so that a hold of ten seconds takes no time.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BridgeError, bridgeApi } from '../../src/client/api/bridge';
import { PlugCard, PrinterOffPanel } from '../../src/client/components/printer/PlugCard';
import { formatClock } from '../../src/shared/format';
import { dismissToast, getToasts } from '../../src/client/lib/toast';
import type { BridgePlugStatus } from '../../src/shared/bridge';
import {
  CATALOGS,
  plug,
  PLUG_OFF,
  PLUG_ON,
  renderApp,
  REVISION,
  SETTINGS,
  settle,
  useLanguage,
} from './harness';

const card = (status: BridgePlugStatus | undefined) =>
  renderApp(<PlugCard plug={status} settings={SETTINGS} revision={REVISION} />);
const offPanel = (status: BridgePlugStatus) =>
  renderApp(<PrinterOffPanel plug={status} settings={SETTINGS} revision={REVISION} />);

const AT = '2026-12-18T21:40:00.000Z';
const switchOff = () => screen.getByRole('button', { name: /^Switch off/ }) as HTMLButtonElement;
const switchOn = () => screen.getByRole('button', { name: /^Switch on/ }) as HTMLButtonElement;
const noSwitchOff = () => screen.queryByRole('button', { name: /^Switch off/ });
const noSwitchOn = () => screen.queryByRole('button', { name: /^Switch on/ });
const toasts = () => getToasts().map((toast) => [toast.tone, toast.message]);

beforeEach(() => {
  for (const toast of getToasts()) dismissToast(toast.id);
});

/** A bridge that follows every switch. */
function bridgeSwitches(followed = true) {
  return vi.spyOn(bridgeApi, 'switchPlug').mockImplementation(async (_settings, request) => ({
    requested: request.state,
    followed,
    plug: request.state === 'on' ? PLUG_ON : PLUG_OFF,
  }));
}

describe('the plug card', () => {
  it('is nothing before the bridge answered and for a bridge without a plug', () => {
    expect(card(undefined).container.textContent).toBe('');
  });

  it('is nothing for a bridge that says it has no plug', () => {
    expect(card(plug({ configured: false })).container.textContent).toBe('');
  });

  it('shows a plug that is on: its state, the power and today’s energy, and only the off switch', () => {
    card(PLUG_ON);
    const region = screen.getByRole('region', { name: /Smart plug/ });
    expect(within(region).getByText('on')).toBeTruthy();
    expect(within(region).getByText('13.2 W')).toBeTruthy();
    expect(within(region).getByText('0.483 kWh')).toBeTruthy();
    expect(within(region).getByText('230 V · 0.19 A · 49 Hz')).toBeTruthy();
    expect(switchOff().disabled).toBe(false);
    expect(switchOff().getAttribute('aria-label')).toBe('Switch off, hold for 2 s');
    expect(noSwitchOn()).toBeNull();
    expect(within(region).queryByRole('list')).toBeNull();
    expect(within(region).queryByRole('status')).toBeNull();
  });

  it('shows a plug that is off with only the on switch', () => {
    card(PLUG_OFF);
    expect(screen.getByText('off')).toBeTruthy();
    expect(switchOn().disabled).toBe(false);
    expect(switchOn().getAttribute('aria-label')).toBe('Switch on, hold for 2 s');
    expect(noSwitchOff()).toBeNull();
  });

  it('marks a simulated plug and says when it switches itself off', () => {
    card(plug({ simulated: true, auto_off: { enabled: true, minutes: 20, due_at: AT } }));
    expect(screen.getByText('simulated')).toBeTruthy();
    expect(screen.getByText(`Switches off by itself at ${formatClock(AT)}`)).toBeTruthy();
  });

  it('greys values that are not current, says since when, and marks the energy', () => {
    card(plug({ state_stale: true, energy_stale: true }));
    expect(screen.getByText(`As of ${formatClock(AT)} – no current values from the plug.`)).toBeTruthy();
    expect(screen.getByText(/not current/)).toBeTruthy();
    expect(screen.getByText('13.2 W').className).toContain('text-muted');
  });

  it('says it waits for the first report, and still shows the switches', () => {
    card(plug({ bridge_online: null, available: null, state: null, power_w: null, today_kwh: null }));
    expect(screen.getByRole('status').textContent).toBe('Waiting for the first report of the plug.');
    expect(screen.getByText('unknown')).toBeTruthy();
    // Without a known state both switches are offered (the off is the one to a plug that may be on).
    expect(switchOn()).toBeTruthy();
    expect(switchOff()).toBeTruthy();
  });

  it.each([
    ['the broker is not connected', { broker_connected: false }, CATALOGS.en.plug.offline.broker],
    ['the MQTT bridge is offline', { bridge_online: false }, CATALOGS.en.plug.offline.bridge],
    ['the plug is not reached', { available: false }, CATALOGS.en.plug.offline.plug],
  ] as const)(
    'says "offline" and why when %s, and disables the switch with a pointer to the reason',
    (_, changes, text) => {
      card(plug(changes, { can_on: false, can_off: false, unavailable: 'unavailable' }));
      const status = screen.getByRole('status');
      expect(status.textContent).toBe(text);
      expect(screen.getByText('offline')).toBeTruthy();
      expect(switchOff().disabled).toBe(true);
      expect(switchOff().getAttribute('aria-describedby')).toBe(status.id);
      // The reason stands above: no second line under the switch.
      expect(screen.queryByText(CATALOGS.en.plug.unavailable.unavailable)).toBeNull();
    },
  );

  it('shows no warning of the off while the plug is offline', () => {
    card(
      plug({ available: false }, { can_off: false, unavailable: 'unavailable', off_warnings: ['off_hot'] }),
    );
    expect(screen.queryByText(CATALOGS.en.plug.offWarning.off_hot)).toBeNull();
  });

  it('disables both switches while a switch has not been reported yet, and says so', () => {
    card(plug({ state: null }, { pending: 'off' }));
    expect(screen.getByText('switching off')).toBeTruthy();
    expect(switchOn().disabled).toBe(true);
    expect(switchOff().disabled).toBe(true);
    expect(screen.getAllByText('The plug has not reported the last switch yet.').length).toBeGreaterThan(0);
  });

  it('puts what to know before the off under the switch, most important first, and never locks the off', () => {
    card(plug({}, { off_warnings: ['off_hot', 'off_power_high'] }));
    const list = screen.getByRole('list');
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([CATALOGS.en.plug.offWarning.off_hot, CATALOGS.en.plug.offWarning.off_power_high]);
    expect(switchOff().disabled).toBe(false);
    expect(switchOff().getAttribute('aria-describedby')).toBe(list.id);
    expect(switchOff().getAttribute('aria-label')).toBe('Switch off, hold for 2 s');
  });

  it('says a warning code it does not know in general words', () => {
    card(plug({}, { off_warnings: ['off_from_the_future' as never] }));
    expect(screen.getByText('The bridge has a note on switching off.')).toBeTruthy();
  });

  it('turns the off into the emergency hold while the printer prints, with the first warning in red', () => {
    card(plug({}, { off_hold: 'emergency', off_warnings: ['off_printing', 'off_hot'] }));
    expect(switchOff().getAttribute('aria-label')).toBe('Switch off, hold for 10 s – emergency stop');
    expect(switchOff().disabled).toBe(false);
    const [first, second] = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(first?.textContent).toBe(CATALOGS.en.plug.offWarning.off_printing);
    expect(first?.className).toContain('text-bad');
    expect(second?.className).not.toContain('text-bad');
  });

  it('states the reason of a refused off under the switch before anybody tries', () => {
    card(plug({}, { can_off: false, unavailable: 'broker_unreachable' }));
    expect(switchOff().disabled).toBe(true);
    expect(screen.getByText(CATALOGS.en.plug.unavailable.broker_unreachable)).toBeTruthy();
  });
});

describe('the holds that switch the plug', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
    });
  });

  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  const press = (target: HTMLElement) => fireEvent.pointerDown(target, { button: 0, pointerId: 1 });
  const lift = (target: HTMLElement) => fireEvent.pointerUp(target, { button: 0, pointerId: 1 });

  it('does nothing for a press that ends early, and does not fire on a plain click', async () => {
    const bridge = bridgeSwitches();
    card(PLUG_ON);
    press(switchOff());
    await advance(1_500);
    lift(switchOff());
    await advance(1_000);
    fireEvent.click(switchOff());
    await advance(100);
    expect(bridge).not.toHaveBeenCalled();
  });

  it('switches off once the 2 s are held, and says the plug followed', async () => {
    const bridge = bridgeSwitches();
    card(PLUG_ON);
    press(switchOff());
    await advance(1_900);
    expect(bridge).not.toHaveBeenCalled();
    await advance(300);
    expect(bridge).toHaveBeenCalledTimes(1);
    expect(bridge).toHaveBeenCalledWith(SETTINGS, { state: 'off' });
    expect(toasts()).toEqual([['success', 'The plug is off.']]);
    lift(switchOff());
  });

  it('switches on after a hold, and says the printer starts', async () => {
    const bridge = bridgeSwitches();
    card(PLUG_OFF);
    press(switchOn());
    await advance(2_100);
    expect(bridge).toHaveBeenCalledWith(SETTINGS, { state: 'on' });
    expect(toasts()).toEqual([['success', 'The plug is on. The printer starts.']]);
  });

  it('says so when the switch was only sent and the plug has not followed', async () => {
    bridgeSwitches(false);
    card(PLUG_OFF);
    press(switchOn());
    await advance(2_100);
    expect(toasts()).toEqual([['info', 'Switch sent. The plug has not reported it yet.']]);
  });

  it('needs the 10 s for the emergency stop, and sends it with `emergency: true`', async () => {
    const bridge = bridgeSwitches();
    card(plug({}, { off_hold: 'emergency', off_warnings: ['off_printing'] }));
    press(switchOff());
    await advance(9_900);
    expect(bridge).not.toHaveBeenCalled();
    await advance(300);
    expect(bridge).toHaveBeenCalledTimes(1);
    expect(bridge).toHaveBeenCalledWith(SETTINGS, { state: 'off', emergency: true });
  });

  it('holds with the keyboard too (Space), and lets go of it early', async () => {
    const bridge = bridgeSwitches();
    card(PLUG_ON);
    fireEvent.keyDown(switchOff(), { key: ' ' });
    await advance(1_000);
    fireEvent.keyUp(switchOff(), { key: ' ' });
    await advance(2_000);
    expect(bridge).not.toHaveBeenCalled();
    fireEvent.keyDown(switchOff(), { key: ' ' });
    await advance(2_100);
    expect(bridge).toHaveBeenCalledTimes(1);
  });

  it('does not start a hold on a disabled switch', async () => {
    const bridge = bridgeSwitches();
    card(plug({}, { can_off: false, unavailable: 'unavailable' }));
    press(switchOff());
    await advance(11_000);
    expect(bridge).not.toHaveBeenCalled();
  });

  it('shows the bridge’s words for a refused off, and turns to the emergency hold when it asks for one', async () => {
    const bridge = vi
      .spyOn(bridgeApi, 'switchPlug')
      .mockRejectedValue(
        new BridgeError('http', 'Not now.', 409, 'conflict', [
          { path: 'plug.off_needs_emergency', message: 'The printer is printing: hold for 10 s.' },
        ]),
      );
    card(PLUG_ON);
    press(switchOff());
    await advance(2_100);
    lift(switchOff());
    await advance(0);
    expect(bridge).toHaveBeenCalledTimes(1);
    expect(toasts()).toEqual([['error', 'The printer is printing: hold for 10 s.']]);
    expect(switchOff().getAttribute('aria-label')).toBe('Switch off, hold for 10 s – emergency stop');
  });

  it('keeps the other switch out of the way while one is on its way', async () => {
    let finish: (value: Awaited<ReturnType<typeof bridgeApi.switchPlug>>) => void = () => undefined;
    vi.spyOn(bridgeApi, 'switchPlug').mockReturnValue(new Promise((resolve) => (finish = resolve)));
    card(plug({ state: null }));
    const held = switchOff();
    press(held);
    await advance(2_100);
    lift(held);
    expect(screen.getByRole('button', { name: 'Switching off …' }).hasAttribute('disabled')).toBe(true);
    expect(switchOn().disabled).toBe(true);
    await act(async () => finish({ requested: 'off', followed: true, plug: PLUG_OFF }));
  });
});

describe('the printer-off panel', () => {
  const heading = () => screen.getByRole('heading', { name: 'Printer off' });

  it('stands in the camera’s place with a frame and the hold to switch on, while a camera is expected', async () => {
    vi.spyOn(bridgeApi, 'camera').mockResolvedValue({ available: true });
    offPanel(PLUG_OFF);
    await settle();
    expect(screen.getByText('Switch it on with its plug. It starts in about a minute.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Camera' })).toBeTruthy();
    expect(switchOn().disabled).toBe(false);
    expect(noSwitchOff()).toBeNull();
  });

  it('is the compact box without a camera, with the same switch', async () => {
    vi.spyOn(bridgeApi, 'camera').mockResolvedValue({ available: false });
    offPanel(PLUG_OFF);
    // The case before leaves the camera remembered as there, so the frame shows until the camera's answer is in:
    // one tick is not always enough on a slow runner.
    await waitFor(() => expect(heading().tagName).toBe('H2'));
    expect(screen.queryByRole('heading', { name: 'Camera' })).toBeNull();
    expect(switchOn().disabled).toBe(false);
    expect(switchOn().closest('section')?.getAttribute('aria-labelledby')).toBe(heading().id);
  });

  it('disables the switch and says why when the plug cannot be switched', async () => {
    vi.spyOn(bridgeApi, 'camera').mockResolvedValue({ available: false });
    offPanel(plug({ state: 'off' }, { can_on: false, unavailable: 'broker_unreachable' }));
    await settle();
    expect(switchOn().disabled).toBe(true);
    expect(screen.getByText(CATALOGS.en.plug.unavailable.broker_unreachable).id).toBe(
      switchOn().getAttribute('aria-describedby'),
    );
  });
});

describe('English and German', () => {
  const scenes: [string, () => ReactElement][] = [
    ['on', () => <PlugCard plug={PLUG_ON} settings={SETTINGS} revision={REVISION} />],
    ['off', () => <PlugCard plug={PLUG_OFF} settings={SETTINGS} revision={REVISION} />],
    [
      'emergency',
      () => (
        <PlugCard
          plug={plug({}, { off_hold: 'emergency', off_warnings: ['off_printing', 'off_hot'] })}
          settings={SETTINGS}
          revision={REVISION}
        />
      ),
    ],
    [
      'offline',
      () => <PlugCard plug={plug({ bridge_online: false })} settings={SETTINGS} revision={REVISION} />,
    ],
  ];

  it.each(['en', 'de'] as const)('says everything in %s, with no missing text', (lang) => {
    useLanguage(lang);
    const p = CATALOGS[lang].plug;
    const rendered = scenes.map(([name, scene]) => {
      const { container, unmount } = renderApp(scene());
      const text = container.textContent ?? '';
      const names = [...container.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));
      unmount();
      return [name, text, names] as const;
    });
    const [on, off, emergency, offline] = rendered;
    expect(on?.[1]).toContain(p.title);
    expect(on?.[2]).toEqual([`${p.switchOff}, ${p.holdHint}`]);
    expect(off?.[2]).toEqual([`${p.switchOn}, ${p.holdHint}`]);
    expect(emergency?.[2]).toEqual([`${p.switchOff}, ${p.emergencyHint}`]);
    expect(emergency?.[1]).toContain(p.offWarning.off_printing);
    expect(emergency?.[1]).toContain(p.offWarning.off_hot);
    expect(offline?.[1]).toContain(p.offline.bridge);
    for (const [, text] of rendered) expect(text).not.toMatch(/undefined|\[object|NaN/);
  });
});
