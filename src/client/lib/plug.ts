// The printer's smart plug (AP-44) as the printer view shows it: what the card says, what a switch would do, the
// texts of a refused switch, whether the printer is off, and how often the app asks. DOM-free; the texts are in the
// catalogs (`t.plug`). The bridge owns the plug through an MQTT bridge on the server (Home Assistant uses the plug
// too); the app only reads `GET /api/plug` and the live `plug` message, and switches with `POST /api/plug/switch`.

import type { BridgePlugStatus, PrinterSnapshot } from '../../shared/bridge';
import { formatEuro } from '../../shared/filaments';
import { formatClock } from '../../shared/format';
import { formatNumber, LOCALES, type Language } from '../../shared/i18n/core';
import {
  BRIDGE_PLUG_OFF_NEEDS_EMERGENCY,
  BRIDGE_PLUG_OFF_WARNINGS,
  BRIDGE_PLUG_UNAVAILABLE_REASONS,
  type BridgePlugOffHold,
  type BridgePlugOffWarning,
  type BridgePlugUnavailableReason,
} from '../../shared/printer';
import { BridgeError } from '../api/bridge';
import type { Messages } from '../i18n';
import { bridgeActionErrorMessage } from './bridgeQueue';
import type { Light } from './printer';

const isOffWarning = (code: string): code is BridgePlugOffWarning =>
  (BRIDGE_PLUG_OFF_WARNINGS as readonly string[]).includes(code);
const isUnavailableReason = (code: string): code is BridgePlugUnavailableReason =>
  (BRIDGE_PLUG_UNAVAILABLE_REASONS as readonly string[]).includes(code);

// --- What the card says ----------------------------------------------------------------------------------------

/**
 * Whether the plug can be read: `online`; `waiting` for the first word of the MQTT bridge; or offline because the
 * bruno bridge has no connection to the broker (`broker`), the MQTT bridge that owns the plug is offline (`bridge`),
 * or it does not reach the plug (`plug`).
 */
export type PlugAvailability = 'online' | 'waiting' | 'broker' | 'bridge' | 'plug';

export function plugAvailability(plug: BridgePlugStatus): PlugAvailability {
  if (!plug.broker_connected) return 'broker';
  if (plug.bridge_online === false) return 'bridge';
  if (plug.available === false) return 'plug';
  if (plug.bridge_online === null || plug.available === null || plug.state === null) return 'waiting';
  return 'online';
}

export interface PlugFact {
  label: string;
  value: string;
}

export interface PlugView {
  availability: PlugAvailability;
  /** The state word of the card (`[an]`, `[aus]`, `[schaltet aus]`, `[offline]`) and its light. */
  stateText: string;
  light: Light;
  /** One line for a plug that cannot be read (why); `null` when it can. */
  offlineText: string | null;
  /** The power now, large; `null` when not known. */
  power: string | null;
  /** Today's energy of the plug's own counter. */
  today: string | null;
  /** Voltage, current and frequency, for the details. */
  facts: PlugFact[];
  /** The values are older than the bridge trusts (60 s; the counter 5 min): "as of 21:40", greyed. */
  staleText: string | null;
  energyStale: boolean;
  /** When the automatic off will switch it off, if it is due. */
  autoOffText: string | null;
}

const kwhFormats = new Map<string, Intl.NumberFormat>();
/**
 * "0,483", "1,25": three decimals below 1 kWh (the plug sends three; a short print uses a few Wh), two above. Not
 * `formatNumber`, which stops at two.
 */
export function kwhText(kwh: number, lang: Language): string {
  const digits = Math.abs(kwh) < 1 ? 3 : 2;
  const key = `${lang}:${digits}`;
  let format = kwhFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(LOCALES[lang], { maximumFractionDigits: digits });
    kwhFormats.set(key, format);
  }
  return format.format(kwh);
}

/** "13,2 W". */
export function wattText(watts: number, t: Messages, lang: Language): string {
  return t.plug.watts(formatNumber(Math.round(watts * 10) / 10, lang));
}

/** The plug as the card shows it; `null` for a bridge without a plug (nothing is shown) or before the first answer. */
export function plugView(plug: BridgePlugStatus | undefined, t: Messages, lang: Language): PlugView | null {
  if (!plug?.configured) return null;
  const p = t.plug;
  const availability = plugAvailability(plug);
  const pending = plug.switch.pending ?? null;
  const offline = availability !== 'online' && availability !== 'waiting';

  let stateText: string;
  let light: Light;
  if (offline) {
    stateText = p.state.offline;
    light = { tone: 'warn', live: false };
  } else if (pending) {
    stateText = pending === 'on' ? p.state.switchingOn : p.state.switchingOff;
    light = { tone: 'accent', live: true };
  } else if (plug.state === 'on') {
    stateText = p.state.on;
    light = { tone: 'ok', live: false };
  } else if (plug.state === 'off') {
    stateText = p.state.off;
    light = { tone: 'muted', live: false };
  } else {
    stateText = p.state.unknown;
    light = { tone: 'ink', live: false };
  }

  const facts: PlugFact[] = [];
  if (plug.voltage_v !== null) {
    facts.push({ label: p.voltage, value: p.volts(formatNumber(Math.round(plug.voltage_v), lang)) });
  }
  if (plug.current_a !== null) {
    facts.push({
      label: p.current,
      value: p.amperes(formatNumber(Math.round(plug.current_a * 100) / 100, lang)),
    });
  }
  if (plug.freq_hz !== null) {
    facts.push({ label: p.frequency, value: p.hertz(formatNumber(Math.round(plug.freq_hz), lang)) });
  }

  const dueAt = plug.auto_off?.due_at ?? null;
  return {
    availability,
    stateText,
    light,
    offlineText: offline ? p.offline[availability] : availability === 'waiting' ? p.waiting : null,
    power: plug.power_w === null ? null : wattText(plug.power_w, t, lang),
    today: plug.today_kwh === null ? null : p.kwh(kwhText(plug.today_kwh, lang)),
    facts,
    staleText: plug.state_stale && plug.state_at !== null ? p.asOf(formatClock(plug.state_at)) : null,
    energyStale: plug.energy_stale,
    autoOffText: dueAt !== null && plug.state === 'on' ? p.autoOff(formatClock(dueAt)) : null,
  };
}

// --- What a switch would do ------------------------------------------------------------------------------------

export interface PlugSwitchAction {
  /** The button is shown (the plug is not in that state already). */
  visible: boolean;
  enabled: boolean;
  /** Why it cannot be done now, shown before anybody tries; `null` when it can. */
  reason: string | null;
}

export interface PlugOffAction extends PlugSwitchAction {
  /** `normal`: hold 2 s; `emergency`: the printer prints – hold 10 s, sent with `emergency: true`. */
  hold: BridgePlugOffHold;
  /** What to know before switching off, most important first: hints under the switch, not a lock. */
  warnings: string[];
}

/** How long the off is held: 2 s, or 10 s as an emergency stop while the printer prints (owner, 2026-12-19). */
export const PLUG_OFF_HOLD_MS: Record<BridgePlugOffHold, number> = { normal: 2_000, emergency: 10_000 };

/** A warning before the off in plain words; a code the app does not know in general words. */
export function plugOffWarningText(code: string, t: Messages): string {
  return isOffWarning(code) ? t.plug.offWarning[code] : t.plug.offWarningOther;
}

/** The warnings of the status, most important first: `off_warnings`, or an older bridge's `off_refused`. */
function offWarningCodes(plug: BridgePlugStatus): string[] {
  const { off_warnings: warnings, off_refused: refused } = plug.switch;
  if (warnings !== undefined) return warnings;
  return refused ? [refused] : [];
}

/** Why the plug cannot be switched at all. */
export function plugUnavailableText(code: string, t: Messages): string {
  return isUnavailableReason(code) ? t.plug.unavailable[code] : t.plug.unavailableOther;
}

/**
 * The two switches of the card. "Switch on" while the plug is not on, "Switch off" while it is not off (both while
 * its state is unknown). Both are disabled only while a switch is pending or the plug cannot be switched (or the
 * bridge says no, `can_on`/`can_off`); warnings never lock the off (owner, 2026-12-19): they stand under the switch,
 * and while the printer prints the off is the 10 s emergency hold (`off_hold`, or `emergency` from a 409
 * `off_needs_emergency`).
 */
export function plugSwitchActions(
  plug: BridgePlugStatus,
  t: Messages,
  emergency = false,
): { on: PlugSwitchAction; off: PlugOffAction } {
  const { switch: s } = plug;
  const pending = s.pending ?? null;
  const unavailable = s.unavailable ?? null;
  const blocked =
    pending !== null ? t.plug.pending : unavailable !== null ? plugUnavailableText(unavailable, t) : null;
  const warnings = offWarningCodes(plug).map((code) => plugOffWarningText(code, t));
  const onReason = blocked ?? (s.can_on ? null : t.plug.unavailableOther);
  // An older bridge refused with a warning's code: say that one, else the general words.
  const offReason = blocked ?? (s.can_off ? null : (warnings[0] ?? t.plug.unavailableOther));
  return {
    on: { visible: plug.state !== 'on', enabled: onReason === null, reason: onReason },
    off: {
      visible: plug.state !== 'off',
      enabled: offReason === null,
      reason: offReason,
      hold: emergency || s.off_hold === 'emergency' ? 'emergency' : 'normal',
      // The reason already says the first one.
      warnings: offReason !== null && warnings[0] === offReason ? warnings.slice(1) : warnings,
    },
  };
}

/** A 409 that asks for the emergency hold (`plug.off_needs_emergency`): the switch turns to the 10 s hold. */
export function needsEmergencyHold(error: unknown): boolean {
  return plugErrorCode(error) === BRIDGE_PLUG_OFF_NEEDS_EMERGENCY;
}

/**
 * The plug's code of a refused switch: `details[0].path` without `plug.` (`off_hot`, `broker_unreachable`). The
 * only place that reads where the bridge puts it.
 */
export function plugErrorCode(error: unknown): string | null {
  if (!(error instanceof BridgeError)) return null;
  const path = error.details[0]?.path ?? '';
  return path.startsWith('plug.') ? path.slice('plug.'.length) : null;
}

/**
 * What a failed switch says: for a refused off (409) and a plug that cannot be switched (503) the bridge's own text
 * of its reason (`details[0].message`, in the app's language; the 409's message is only the general "not now"),
 * else its message, else the catalog's words for the code; every other failure as the other actions say it.
 */
export function plugSwitchErrorText(error: unknown, t: Messages, appOrigin: string): string {
  const code = plugErrorCode(error);
  if (code !== null && error instanceof BridgeError) {
    const own = [error.details[0]?.message, error.message].find(
      (text) => text !== undefined && text.trim() !== '',
    );
    if (own !== undefined) return own;
    if (code === BRIDGE_PLUG_OFF_NEEDS_EMERGENCY) return t.plug.needsEmergency;
    return isOffWarning(code) ? plugOffWarningText(code, t) : plugUnavailableText(code, t);
  }
  return bridgeActionErrorMessage(error, t, appOrigin);
}

// --- The printer off -------------------------------------------------------------------------------------------

/**
 * The printer has no power: the bridge does not reach it and the plug says it is off, with a fresh report (a
 * printer that still reports is never "off", also right after the switch). The printer view then says "off"
 * instead of "unreachable" and offers to switch it on where the camera would be.
 */
export function printerPoweredOff(plug: BridgePlugStatus | undefined, printerReachable: boolean): boolean {
  return (
    !printerReachable &&
    plug !== undefined &&
    plug.configured &&
    plugAvailability(plug) === 'online' &&
    plug.state === 'off' &&
    !plug.state_stale
  );
}

/**
 * What the bridge saw last, for the printer view while the printer is off: "Zuletzt: bracket · 82 %, 22:25". Out of
 * reach the bridge keeps the last job (name, progress) with the state `unknown` (bridge
 * src/services/printer/state.ts), so the line names the job and its progress, and the state only when the snapshot
 * still has one. `null` when nothing is known.
 */
export function lastKnownText(snapshot: PrinterSnapshot, t: Messages, lang: Language): string | null {
  const { state, job, connection } = snapshot;
  const time = connection.last_report_at;
  const progress = job?.progress_percent ?? null;
  const facts = [
    // The state as the design writes states: one lowercase word.
    state === 'unknown' ? null : t.printer.state[state].toLocaleLowerCase(lang),
    job ? (job.name ?? t.printer.jobUnnamed) : null,
    job && progress !== null ? t.printer.percent(formatNumber(progress, lang)) : null,
  ].filter((fact): fact is string => fact !== null);
  if (time === null && facts.length === 0) return null;
  return t.plug.lastKnown(facts.join(' · '), time === null ? null : formatClock(time));
}

/**
 * How old a cached plug answer may be for the navigation's "off" (it reads the printer view's query without polling
 * of its own; after leaving the page the answer ages).
 */
export const PLUG_NAV_FRESH_MS = 60_000;

/** The cached plug answer if it is fresh enough for the navigation's "off", else `undefined`. */
export function freshPlugForNav(
  plug: BridgePlugStatus | undefined,
  updatedAtMs: number,
  nowMs: number,
): BridgePlugStatus | undefined {
  return plug !== undefined && nowMs - updatedAtMs <= PLUG_NAV_FRESH_MS ? plug : undefined;
}

// --- How often the app asks ------------------------------------------------------------------------------------

export const PLUG_POLL_MS = {
  /** The plug reports every 10 s. */
  visible: 10_000,
  /** The live connection brings every change: a slow check besides. */
  live: 60_000,
  error: 30_000,
} as const;

/**
 * `false`: not at all – a hidden tab, a bridge without a plug (`configured: false`), an older bridge without the
 * plug API (404), a token it refuses.
 */
export function plugPollInterval({
  visible,
  live,
  error,
  configured,
}: {
  visible: boolean;
  live: boolean;
  error: unknown;
  /** From the last answer; `undefined` before the first. */
  configured?: boolean;
}): number | false {
  if (!visible || configured === false) return false;
  if (error) {
    if (
      error instanceof BridgeError &&
      (error.status === 404 ||
        error.kind === 'unauthorized' ||
        error.kind === 'forbidden' ||
        error.kind === 'unsupported_version')
    ) {
      return false;
    }
    return PLUG_POLL_MS.error;
  }
  return live ? PLUG_POLL_MS.live : PLUG_POLL_MS.visible;
}

// --- The energy of a print -------------------------------------------------------------------------------------

/**
 * "0,52 kWh · 0,16 €": a print's energy from the plug (the bridge reports it in Wh with its end) and its cost as
 * the bridge computed it with its price per kWh; `null` without a plug.
 */
export function energyText(
  wh: number | null,
  costEur: number | null,
  t: Messages,
  lang: Language,
): string | null {
  if (wh === null) return null;
  const kwh = t.plug.kwh(kwhText(wh / 1000, lang));
  return costEur === null ? kwh : `${kwh} · ${formatEuro(costEur, lang)}`;
}
