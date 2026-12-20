import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BridgeError,
  isBridgePlugStatus,
  isBridgePlugSwitchResult,
  plugOfLiveMessage,
} from '../../../src/client/api/bridge';
import {
  energyText,
  freshPlugForNav,
  kwhText,
  lastKnownText,
  PLUG_NAV_FRESH_MS,
  plugAvailability,
  plugErrorCode,
  plugOffWarningText,
  PLUG_OFF_HOLD_MS,
  needsEmergencyHold,
  plugPollInterval,
  plugSwitchActions,
  plugSwitchErrorText,
  plugView,
  PLUG_POLL_MS,
  printerPoweredOff,
} from '../../../src/client/lib/plug';
import { navPrinter } from '../../../src/client/lib/printer';
import { startPrinterLive, type LiveSocket } from '../../../src/client/lib/printerLive';
import {
  BridgePlugStatusSchema,
  BridgePlugSwitchResultSchema,
  type BridgePlugStatus,
  type PrinterSnapshot,
} from '../../../src/shared/bridge';
import { formatEuro } from '../../../src/shared/filaments';
import { formatClock } from '../../../src/shared/format';
import { DE, EN } from './messages';

const AT = '2026-12-18T21:40:00.000Z';
const ORIGIN = 'https://app.example.net';

/** A plug that is on and reports, as `GET /api/plug` answers. */
const ON: BridgePlugStatus = {
  configured: true,
  simulated: false,
  broker_connected: true,
  bridge_online: true,
  available: true,
  state: 'on',
  power_w: 13.22,
  voltage_v: 230,
  current_a: 0.185,
  freq_hz: 49,
  state_at: AT,
  state_stale: false,
  today_kwh: 0.483,
  energy_at: AT,
  energy_stale: false,
  switch: {
    can_on: true,
    can_off: true,
    unavailable: null,
    off_hold: 'normal',
    off_warnings: [],
    pending: null,
  },
  auto_off: { enabled: false, minutes: null, due_at: null },
};
const plug = (changes: Partial<BridgePlugStatus> = {}, sw: Partial<BridgePlugStatus['switch']> = {}) => ({
  ...ON,
  ...changes,
  switch: { ...ON.switch, ...sw },
});
const OFF = plug({ state: 'off', power_w: 0, current_a: 0 });
/** The answer of a bridge without a plug (`offPlugStatus` of the bridge). */
const NOT_CONFIGURED = plug(
  {
    configured: false,
    broker_connected: false,
    bridge_online: null,
    available: null,
    state: null,
    power_w: null,
    voltage_v: null,
    current_a: null,
    freq_hz: null,
    state_at: null,
    state_stale: true,
    today_kwh: null,
    energy_at: null,
    energy_stale: true,
  },
  { can_on: false, can_off: false, unavailable: 'not_configured' },
);

const refused = (status: number, code: string, message: string) =>
  new BridgeError('http', message, status, status === 409 ? 'conflict' : 'unavailable', [
    { path: `plug.${code}`, message },
  ]);

describe('the plug guards agree with the zod schemas', () => {
  const samples: [string, unknown][] = [
    // As the bridge's simulated plug (MOCK_HARDWARE, bridge 871d9a4) answered `GET /api/plug`.
    [
      'the simulated plug of the bridge',
      {
        configured: true,
        simulated: true,
        broker_connected: true,
        bridge_online: true,
        available: true,
        state: 'on',
        power_w: 13.2,
        voltage_v: 230,
        current_a: 0.057,
        freq_hz: 50,
        state_at: '2026-12-18T21:40:29Z',
        state_stale: false,
        today_kwh: 0,
        energy_at: '2026-12-18T21:39:39Z',
        energy_stale: false,
        switch: { can_on: true, can_off: true, unavailable: null, off_refused: null, pending: null },
        auto_off: { enabled: false, minutes: null, due_at: null },
      },
    ],
    ['on', ON],
    ['off', OFF],
    ['not configured', NOT_CONFIGURED],
    ['without the newer fields', (({ simulated: _s, auto_off: _a, ...rest }) => rest)(ON)],
    [
      'switch without unavailable and pending',
      { ...ON, switch: { can_on: true, can_off: false, off_refused: 'off_hot' } },
    ],
    [
      'an older bridge that refuses',
      plug({}, { can_off: false, off_refused: 'off_hot', off_warnings: undefined }),
    ],
    ['a refusal a newer bridge adds', plug({}, { can_off: false, off_refused: 'off_door_open' })],
    ['an empty refusal', plug({}, { off_refused: '' })],
    [
      'the emergency hold with warnings',
      plug({}, { off_hold: 'emergency', off_warnings: ['off_printing', 'off_hot'] }),
    ],
    ['a hold a newer bridge adds', plug({}, { off_hold: 'very_long' as 'normal' })],
    ['an empty hold', plug({}, { off_hold: '' as 'normal' })],
    ['warnings not a list', plug({}, { off_warnings: 'off_hot' as unknown as string[] })],
    ['an empty warning', plug({}, { off_warnings: [''] })],
    ['a state the app does not know', plug({ state: 'standby' as 'on' })],
    ['a pending state the app does not know', plug({}, { pending: 'toggle' as 'on' })],
    ['negative power', plug({ power_w: -1 })],
    ['power as text', plug({ power_w: '13' as unknown as number })],
    ['infinite power', plug({ power_w: Infinity })],
    ['stale as text', plug({ state_stale: 'no' as unknown as boolean })],
    ['without switch', (({ switch: _s, ...rest }) => rest)(ON)],
    ['an empty time', plug({ state_at: '' })],
    ['auto off with minutes 0', plug({ auto_off: { enabled: true, minutes: 0, due_at: null } })],
    ['auto off due', plug({ auto_off: { enabled: true, minutes: 30, due_at: AT } })],
    ['null', null],
  ];
  it.each(samples)('status: %s', (_name, sample) => {
    expect(isBridgePlugStatus(sample)).toBe(BridgePlugStatusSchema.safeParse(sample).success);
  });

  const results: [string, unknown][] = [
    ['followed', { requested: 'off', followed: true, plug: OFF }],
    ['published', { requested: 'on', followed: false, plug: plug({ state: 'off' }, { pending: 'on' }) }],
    ['without the plug', { requested: 'on', followed: true }],
    ['an unknown request', { requested: 'toggle', followed: true, plug: ON }],
  ];
  it.each(results)('switch result: %s', (_name, sample) => {
    expect(isBridgePlugSwitchResult(sample)).toBe(BridgePlugSwitchResultSchema.safeParse(sample).success);
  });

  it('reads the plug of a live message, and nothing of a broken one', () => {
    expect(plugOfLiveMessage({ type: 'plug', plug: ON })).toEqual(ON);
    expect(plugOfLiveMessage({ type: 'plug', plug: { configured: true } })).toBeNull();
    expect(plugOfLiveMessage({ type: 'plug' })).toBeNull();
  });
});

describe('plugAvailability', () => {
  it('names what is down, the broker connection first', () => {
    expect(plugAvailability(ON)).toBe('online');
    expect(plugAvailability(plug({ broker_connected: false, bridge_online: false }))).toBe('broker');
    expect(plugAvailability(plug({ bridge_online: false, available: false }))).toBe('bridge');
    expect(plugAvailability(plug({ available: false }))).toBe('plug');
  });
  it('waits for the first word of the MQTT bridge and the first state', () => {
    expect(plugAvailability(plug({ bridge_online: null }))).toBe('waiting');
    expect(plugAvailability(plug({ available: null }))).toBe('waiting');
    expect(plugAvailability(plug({ state: null }))).toBe('waiting');
  });
});

describe('plugView', () => {
  it('shows nothing for a bridge without a plug and before the first answer', () => {
    expect(plugView(undefined, EN, 'en')).toBeNull();
    expect(plugView(NOT_CONFIGURED, EN, 'en')).toBeNull();
  });

  it('shows the state, the power, today’s energy and the mains values in German', () => {
    const view = plugView(ON, DE, 'de')!;
    expect(view.stateText).toBe('an');
    expect(view.light.tone).toBe('ok');
    expect(view.power).toBe('13,2\u00a0W');
    expect(view.today).toBe('0,483\u00a0kWh');
    expect(view.facts.map((f) => f.value)).toEqual(['230\u00a0V', '0,19\u00a0A', '49\u00a0Hz']);
    expect(view.offlineText).toBeNull();
    expect(view.staleText).toBeNull();
  });

  it('says "plug offline" and why when the plug or its MQTT bridge is down', () => {
    const bridge = plugView(plug({ bridge_online: false }), EN, 'en')!;
    expect(bridge.stateText).toBe('offline');
    expect(bridge.light.tone).toBe('warn');
    expect(bridge.offlineText).toMatch(/^Plug offline: the MQTT bridge that controls it is offline/);
    expect(plugView(plug({ available: false }), DE, 'de')!.offlineText).toMatch(/^Steckdose offline/);
    expect(plugView(plug({ broker_connected: false }), EN, 'en')!.offlineText).toContain('MQTT broker');
  });

  it('marks values older than the bridge trusts with their time', () => {
    const view = plugView(plug({ state_stale: true, energy_stale: true }), EN, 'en')!;
    expect(view.staleText).toBe(`As of ${formatClock(AT)} – no current values from the plug.`);
    expect(view.energyStale).toBe(true);
    // Never reported: no time to name, the values are null anyway.
    expect(plugView(plug({ state_stale: true, state_at: null }), EN, 'en')!.staleText).toBeNull();
  });

  it('shows a pending switch as running, and the automatic off while it is due', () => {
    const pending = plugView(plug({}, { pending: 'off' }), DE, 'de')!;
    expect(pending.stateText).toBe('schaltet aus');
    expect(pending.light).toEqual({ tone: 'accent', live: true });
    const due = plugView(plug({ auto_off: { enabled: true, minutes: 30, due_at: AT } }), EN, 'en')!;
    expect(due.autoOffText).toBe(`Switches off by itself at ${formatClock(AT)}`);
    expect(plugView(OFF, EN, 'en')!.autoOffText).toBeNull();
  });

  it('keeps unknown values unknown, never 0', () => {
    const view = plugView(plug({ power_w: null, today_kwh: null, voltage_v: null }), EN, 'en')!;
    expect(view.power).toBeNull();
    expect(view.today).toBeNull();
    expect(view.facts.map((f) => f.label)).toEqual(['Current', 'Frequency']);
  });
});

describe('plugSwitchActions', () => {
  it('offers off while on and on while off, both while the state is unknown', () => {
    expect(plugSwitchActions(ON, EN)).toMatchObject({
      on: { visible: false },
      off: { visible: true, enabled: true },
    });
    expect(plugSwitchActions(OFF, EN)).toMatchObject({
      on: { visible: true, enabled: true },
      off: { visible: false },
    });
    const unknown = plugSwitchActions(plug({ state: null }), EN);
    expect(unknown.on.visible && unknown.off.visible).toBe(true);
  });

  it('never locks the off for a warning: hints under it, most important first', () => {
    const hot = plugSwitchActions(plug({}, { off_hold: 'normal', off_warnings: ['off_hot'] }), DE);
    expect(hot.off).toEqual({
      visible: true,
      enabled: true,
      reason: null,
      hold: 'normal',
      warnings: ['Düse oder Bett sind noch heiß.'],
    });
    const many = plugSwitchActions(
      plug({}, { off_warnings: ['off_power_high', 'off_unverified', 'off_door_open'] }),
      EN,
    );
    expect(many.off.warnings).toEqual([
      EN.plug.offWarning.off_power_high,
      EN.plug.offWarning.off_unverified,
      EN.plug.offWarningOther,
    ]);
    expect(plugOffWarningText('off_job_active', EN)).toBe(EN.plug.offWarning.off_job_active);
  });

  it('makes the off the 10 s emergency hold while the printer prints, and after a 409 that asks for it', () => {
    const printing = plugSwitchActions(
      plug({}, { off_hold: 'emergency', off_warnings: ['off_printing', 'off_hot'] }),
      DE,
    );
    expect(printing.off).toMatchObject({ enabled: true, hold: 'emergency', reason: null });
    expect(printing.off.warnings[0]).toBe('Der Drucker druckt: Ausschalten bricht den Druck ab.');
    expect(PLUG_OFF_HOLD_MS).toEqual({ normal: 2_000, emergency: 10_000 });
    // The bridge's hold says normal, but it answered 409 off_needs_emergency: the app turns to the long hold.
    expect(plugSwitchActions(plug({}, { off_hold: 'normal' }), EN, true).off.hold).toBe('emergency');
    // An older bridge without off_hold: normal.
    expect(plugSwitchActions(ON, EN).off.hold).toBe('normal');
  });

  it('reads an older bridge that still refuses (off_refused): its code as the reason, normal hold', () => {
    const old = plugSwitchActions(
      plug({}, { can_off: false, off_refused: 'off_printing', off_hold: undefined, off_warnings: undefined }),
      EN,
    );
    expect(old.off).toEqual({
      visible: true,
      enabled: false,
      reason: EN.plug.offWarning.off_printing,
      hold: 'normal',
      warnings: [],
    });
  });

  it('blocks both while a switch is pending or the plug cannot be switched', () => {
    const pending = plugSwitchActions(plug({ state: null }, { pending: 'on' }), EN);
    expect(pending.on).toMatchObject({ enabled: false, reason: EN.plug.pending });
    expect(pending.off).toMatchObject({ enabled: false, reason: EN.plug.pending });
    const down = plugSwitchActions(
      plug({ state: null, available: false }, { can_on: false, can_off: false, unavailable: 'unavailable' }),
      EN,
    );
    expect(down.on.reason).toBe(EN.plug.unavailable.unavailable);
    expect(down.off.reason).toBe(EN.plug.unavailable.unavailable);
  });

  it('follows can_on and can_off of an older answer without reasons', () => {
    const old = plugSwitchActions(
      plug({ state: null }, { can_on: false, can_off: false, unavailable: undefined }),
      EN,
    );
    expect(old.on).toMatchObject({ enabled: false, reason: EN.plug.unavailableOther });
    expect(old.off).toMatchObject({ enabled: false, reason: EN.plug.unavailableOther });
  });
});

describe('a refused switch', () => {
  it('reads the plug’s code from details[0].path', () => {
    expect(plugErrorCode(refused(409, 'off_hot', 'hot'))).toBe('off_hot');
    expect(plugErrorCode(refused(503, 'broker_unreachable', 'x'))).toBe('broker_unreachable');
    expect(
      plugErrorCode(new BridgeError('http', 'x', 409, 'conflict', [{ path: 'state', message: 'x' }])),
    ).toBeNull();
    expect(plugErrorCode(new Error('x'))).toBeNull();
  });

  it('says the bridge’s own text of the reason, else its message, else the catalog’s words', () => {
    const reason = 'Der Drucker druckt oder pausiert. Schalte aus, wenn der Druck zu Ende ist.';
    const offRefused = new BridgeError(
      'http',
      'Der Drucker wird jetzt nicht ausgeschaltet.',
      409,
      'conflict',
      [{ path: 'plug.off_printing', message: reason }],
    );
    expect(plugSwitchErrorText(offRefused, DE, ORIGIN)).toBe(reason);
    expect(plugSwitchErrorText(refused(409, 'off_hot', ''), EN, ORIGIN)).toBe(EN.plug.offWarning.off_hot);
    expect(plugSwitchErrorText(refused(503, 'unavailable', ' '), EN, ORIGIN)).toBe(
      EN.plug.unavailable.unavailable,
    );
    const generalOnly = new BridgeError('http', 'Not now.', 409, 'conflict', [
      { path: 'plug.off_hot', message: '' },
    ]);
    expect(plugSwitchErrorText(generalOnly, EN, ORIGIN)).toBe('Not now.');
  });

  it('reads a 409 that asks for the emergency hold, with the bridge’s text', () => {
    const text = 'Der Drucker druckt: Zum Ausschalten 10 s halten (Not-Aus).';
    const error = new BridgeError('http', text, 409, 'conflict', [
      { path: 'plug.off_needs_emergency', message: text },
    ]);
    expect(needsEmergencyHold(error)).toBe(true);
    expect(plugSwitchErrorText(error, DE, ORIGIN)).toBe(text);
    expect(plugSwitchErrorText(refused(409, 'off_needs_emergency', ''), DE, ORIGIN)).toBe(
      DE.plug.needsEmergency,
    );
    expect(needsEmergencyHold(refused(409, 'off_hot', 'x'))).toBe(false);
  });

  it('says any other failure as the other actions do', () => {
    const timeout = new BridgeError('timeout', 'timeout');
    expect(plugSwitchErrorText(timeout, EN, ORIGIN)).not.toBe('');
  });
});

describe('printerPoweredOff', () => {
  it('only for a printer out of reach and a fresh report of an off plug that can be read', () => {
    expect(printerPoweredOff(OFF, false)).toBe(true);
    expect(printerPoweredOff(OFF, true)).toBe(false);
    expect(printerPoweredOff(ON, false)).toBe(false);
    expect(printerPoweredOff(undefined, false)).toBe(false);
    expect(printerPoweredOff({ ...NOT_CONFIGURED, state: 'off' }, false)).toBe(false);
    expect(printerPoweredOff({ ...OFF, state_stale: true }, false)).toBe(false);
    expect(printerPoweredOff({ ...OFF, available: false }, false)).toBe(false);
    expect(printerPoweredOff({ ...OFF, broker_connected: false }, false)).toBe(false);
  });
});

describe('the printer off after a power cut mid-print', () => {
  const LAST_REPORT = '2026-12-18T21:25:00.000Z';
  /** What the bridge keeps: the last job with the state `unknown`, out of reach since the power went. */
  const CUT: PrinterSnapshot = {
    schema_version: 1,
    generated_at: '2026-12-18T21:40:00.000Z',
    source: 'printer',
    connection: { reachable: false, since: LAST_REPORT, last_report_at: LAST_REPORT },
    state: 'unknown',
    job: {
      name: 'bracket',
      plate: 1,
      progress_percent: 82,
      layer_current: 98,
      layer_total: 120,
      remaining_minutes: 6,
      started_at: '2026-12-18T20:25:00.000Z',
    },
    temperatures: { nozzle: { current: 220, target: 220 }, bed: { current: 55, target: 55 }, chamber: null },
    ams: [],
    external_spool: null,
    plate: { state: 'occupied', since: '2026-12-18T20:25:00.000Z', type: null },
    firmware: { printer: null },
    usb_stick: true,
    door_open: false,
  };

  it('says what the bridge saw last, plainly as such', () => {
    const time = formatClock(LAST_REPORT);
    expect(lastKnownText(CUT, DE, 'de')).toBe(`Zuletzt: bracket · 82 %, ${time}`);
    // A snapshot that still has a state names it.
    expect(lastKnownText({ ...CUT, state: 'printing' }, EN, 'en')).toBe(
      `Last seen: printing · bracket · 82%, ${time}`,
    );
    expect(lastKnownText({ ...CUT, job: null }, DE, 'de')).toBe(`Zuletzt gesehen ${time}`);
    const never = {
      ...CUT,
      state: 'unknown' as const,
      job: null,
      connection: { ...CUT.connection, last_report_at: null },
    };
    expect(lastKnownText(never, EN, 'en')).toBeNull();
  });

  it('shows a quiet "off" in the navigation, no progress and no alarm', () => {
    expect(navPrinter('connected', CUT, DE, 'de', true)).toEqual({
      light: { tone: 'muted', live: false },
      progress: null,
      label: 'Drucker: aus',
      notable: false,
    });
    // Without the plug's word it stays the alarm of a printer out of reach.
    expect(navPrinter('connected', CUT, DE, 'de')).toMatchObject({ progress: null, notable: true });
  });
});

describe('freshPlugForNav', () => {
  it('takes a cached plug answer of the last minute only', () => {
    expect(freshPlugForNav(OFF, 1_000, 1_000 + PLUG_NAV_FRESH_MS)).toBe(OFF);
    expect(freshPlugForNav(OFF, 1_000, 1_001 + PLUG_NAV_FRESH_MS)).toBeUndefined();
    expect(freshPlugForNav(undefined, 1_000, 1_000)).toBeUndefined();
  });
});

describe('plugPollInterval', () => {
  it('asks as often as the plug reports, slowly besides the live connection, never in a hidden tab', () => {
    expect(plugPollInterval({ visible: true, live: false, error: null })).toBe(PLUG_POLL_MS.visible);
    expect(plugPollInterval({ visible: true, live: true, error: null })).toBe(PLUG_POLL_MS.live);
    expect(plugPollInterval({ visible: false, live: false, error: null })).toBe(false);
  });
  it('stops for a bridge without a plug', () => {
    expect(plugPollInterval({ visible: true, live: false, error: null, configured: false })).toBe(false);
    expect(plugPollInterval({ visible: true, live: true, error: null, configured: true })).toBe(
      PLUG_POLL_MS.live,
    );
  });
  it('stops for an older bridge without the plug API and a refused token, retries other failures', () => {
    expect(plugPollInterval({ visible: true, live: false, error: new BridgeError('http', 'x', 404) })).toBe(
      false,
    );
    expect(
      plugPollInterval({ visible: true, live: false, error: new BridgeError('unauthorized', 'x', 401) }),
    ).toBe(false);
    expect(plugPollInterval({ visible: true, live: false, error: new BridgeError('network', 'x') })).toBe(
      PLUG_POLL_MS.error,
    );
  });
});

describe('energyText', () => {
  it('shows a print’s energy in kWh, with the bridge’s cost when it has a price', () => {
    expect(energyText(523, 0.16, DE, 'de')).toBe(`0,523\u00a0kWh · ${formatEuro(0.16, 'de')}`);
    expect(energyText(1234.5, null, EN, 'en')).toBe('1.23\u00a0kWh');
    expect(energyText(0, null, EN, 'en')).toBe('0\u00a0kWh');
    // A short print and a small counter keep their Wh: three decimals below 1 kWh.
    expect(energyText(4, null, DE, 'de')).toBe('0,004\u00a0kWh');
    expect(kwhText(0.003, 'de')).toBe('0,003');
    expect(kwhText(12.3456, 'en')).toBe('12.35');
    expect(energyText(null, 0.2, EN, 'en')).toBeNull();
  });
});

describe('the live plug message', () => {
  class FakeSocket implements LiveSocket {
    static last: FakeSocket | null = null;
    onmessage: LiveSocket['onmessage'] = null;
    onclose: LiveSocket['onclose'] = null;
    onerror: LiveSocket['onerror'] = null;
    constructor(readonly url: string) {
      FakeSocket.last = this;
    }
    close() {}
    send(message: unknown) {
      this.onmessage?.({ data: JSON.stringify(message) });
    }
  }

  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.last = null;
  });
  afterEach(() => vi.useRealTimers());

  it('hands every plug that passes the guard on and ignores a broken one, without giving up', async () => {
    const plugs: BridgePlugStatus[] = [];
    const states: string[] = [];
    const live = startPrinterLive({
      url: 'https://bridge.example.net',
      fetchTicket: async () => 'ticket',
      onSnapshot: () => {},
      onPlug: (p) => plugs.push(p),
      onState: (state) => states.push(state),
      WebSocket: FakeSocket,
    });
    await vi.advanceTimersByTimeAsync(0);
    const socket = FakeSocket.last!;
    socket.send({ type: 'plug', plug: OFF });
    socket.send({ type: 'plug', plug: { configured: 'yes' } });
    socket.send({ type: 'plug', plug: ON });
    expect(plugs).toEqual([OFF, ON]);
    expect(states).not.toContain('stopped');
    live.stop();
  });
});
