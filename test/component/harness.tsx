// What the component tests share: the providers the printer view runs in, the catalogs, and fixtures of the
// bridge's snapshot and plug. The components call the bridge through `bridgeApi`; the tests replace those calls
// (`vi.spyOn(bridgeApi, …)`) and never touch the network.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, type RenderResult } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { i18n } from '../../src/client/i18n';
import type { BridgeSettings } from '../../src/client/lib/bridge';
import type { BridgeJob, BridgePlugStatus, PrinterSnapshot } from '../../src/shared/bridge';
import type { Language } from '../../src/shared/i18n/core';
import { DE, EN } from '../unit/client/messages';

export { DE, EN };
export const CATALOGS = { en: EN, de: DE } as const;

export const SETTINGS: BridgeSettings = { url: 'https://bridge.example.net', token: 'x'.repeat(43) };
export const REVISION = 1;

/** Switches the app's language before a render (the stores are global: `setup.ts` resets it to English). */
export function useLanguage(lang: Language): void {
  act(() => i18n.use(lang, CATALOGS[lang]));
}

export function newQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
}

/** Renders `ui` as the printer view hosts it: a query client (kept for seeding and reading), and a router. */
export function renderApp(
  ui: ReactElement,
  queryClient: QueryClient = newQueryClient(),
): RenderResult & { queryClient: QueryClient; rerenderApp: (next: ReactElement) => void } {
  const wrap = (element: ReactElement) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{element}</MemoryRouter>
    </QueryClientProvider>
  );
  const result = render(wrap(ui));
  return { ...result, queryClient, rerenderApp: (next) => result.rerender(wrap(next)) };
}

/**
 * Lets the promises of the components (a mocked call, a dynamic import, a mutation) and their renders settle. A few
 * rounds of the timer queue, not one: TanStack Query tells its observers in a timer of its own after a mocked call
 * resolves, and a slow CI runner may need a round more.
 */
export async function settle(): Promise<void> {
  for (let round = 0; round < SETTLE_ROUNDS; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

const SETTLE_ROUNDS = 5;

// --- The printer's snapshot ------------------------------------------------------------------------------------

/** A print running, the printer in sight: its last report 1 s before the snapshot. */
export const PRINTING: PrinterSnapshot = {
  schema_version: 1,
  generated_at: '2026-12-18T14:03:01.000Z',
  source: 'printer',
  connection: {
    reachable: true,
    since: '2026-12-18T14:00:00.000Z',
    last_report_at: '2026-12-18T14:03:00.000Z',
  },
  state: 'printing',
  job: {
    name: 'bracket',
    plate: 1,
    progress_percent: 64,
    layer_current: 76,
    layer_total: 120,
    remaining_minutes: 80,
    started_at: '2026-12-18T14:01:00.000Z',
  },
  temperatures: {
    nozzle: { current: 219.6, target: 220 },
    bed: { current: 55.2, target: 55 },
    chamber: null,
  },
  ams: [],
  external_spool: null,
  plate: { state: 'occupied', since: '2026-12-18T14:01:00.000Z', type: 'textured_plate' },
  firmware: { printer: '01.03.00.00' },
  usb_stick: true,
  door_open: false,
  speed_level: 'standard',
  chamber_light: true,
};

export const PAUSED: PrinterSnapshot = { ...PRINTING, state: 'paused' };
export const IDLE: PrinterSnapshot = { ...PRINTING, state: 'idle', job: null, chamber_light: false };
/** The bridge does not reach the printer: it keeps the last job, the state is `unknown`. */
export const OFFLINE: PrinterSnapshot = {
  ...PRINTING,
  state: 'unknown',
  connection: { ...PRINTING.connection, reachable: false },
};
/** The printer's last report is a minute old by the bridge's clock: out of sight, the commands are off. */
export const STALE: PrinterSnapshot = { ...PRINTING, generated_at: '2026-12-18T14:04:00.000Z' };

// --- The plug --------------------------------------------------------------------------------------------------

const AT = '2026-12-18T21:40:00.000Z';

/** A plug that is on and reports, as `GET /api/plug` answers. */
export const PLUG_ON: BridgePlugStatus = {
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

export function plug(
  changes: Partial<BridgePlugStatus> = {},
  sw: Partial<BridgePlugStatus['switch']> = {},
): BridgePlugStatus {
  return { ...PLUG_ON, ...changes, switch: { ...PLUG_ON.switch, ...sw } };
}

export const PLUG_OFF = plug({ state: 'off', power_w: 0, current_a: 0 });

// --- The bridge's queue ----------------------------------------------------------------------------------------

/** A job on hold in the bridge's queue. */
export const JOB: BridgeJob = {
  id: 7,
  request_id: null,
  filename: 'bracket.gcode.3mf',
  plate: 1,
  status: 'QUEUED',
  queue_position: 1,
  on_hold: true,
  preflight: 'passed',
  cancel_requested: false,
  failure_reason: null,
  outcome: null,
  requeued_from: null,
  has_thumbnail: false,
  estimated_time_s: null,
  weight_grams: null,
  plate_type: null,
  nozzle_diameter: null,
  printer_model_id: null,
  printer_model: null,
  md5: null,
  filaments: [],
  objects: [],
  created_at: '2026-12-19T08:00:00.000Z',
  updated_at: '2026-12-19T08:00:00.000Z',
  started_at: null,
  finished_at: null,
  preflight_fingerprint: 'a1.b2.c3',
  power_off_after: false,
};
