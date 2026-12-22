// What the printer view and the navigation make of the bridge's printer snapshot (admins), DOM-free: the polling
// decision and the texts for every value. A value the bridge does not know (`null`) becomes `null` or the word for
// "unknown" here – never 0, never a guess.

import type {
  AmsTray,
  AmsUnit,
  ExternalSpool,
  PlateInfo,
  PrinterJob,
  PrinterSnapshot,
  Temperature,
} from '../../shared/bridge';
import { formatClock, formatMinutes, formatShortDate } from '../../shared/format';
import { formatNumber, type Language } from '../../shared/i18n/core';
import { PRINTER_STAGES, type PrinterStageName, type PrinterState } from '../../shared/printer';
import { BridgeError, type BridgeStatus } from '../api/bridge';
import type { Messages } from '../i18n';

// --- Polling ---------------------------------------------------------------------------------------------------

/** The fallback while the live WebSocket (lib/printerLive.ts) is not delivering: the snapshot is polled. */
export const PRINTER_POLL_MS = {
  /** The printer view while it is visible. */
  page: 5_000,
  /** The navigation entry (progress and light) on every other page. */
  nav: 30_000,
  /** The printer view in a hidden tab. */
  background: 60_000,
  /** The bridge answers, but cannot reach the printer: nothing changes quickly. */
  printerAway: 15_000,
  /** The bridge does not answer: ask again, but without hammering it. */
  bridgeAway: 15_000,
  /** An answer this app cannot read (newer version, something else at the address): a new app or bridge first. */
  unreadable: 60_000,
} as const;

export interface PollContext {
  /** The page is visible (`document.visibilityState`). */
  visible: boolean;
  /** The last snapshot (kept after a failed call). */
  snapshot: PrinterSnapshot | undefined;
  /** The error of the last call, if it failed. */
  error: unknown;
}

export interface PollPolicy {
  /** Interval while visible and everything answers. */
  every: number;
  /** Go on in a hidden tab (slower), or stop there. */
  inBackground: boolean;
}

/** Milliseconds until the next call, or `false` for none (until the settings change or the page shows again). */
export function printerPollInterval(context: PollContext, policy: PollPolicy): number | false {
  const { visible, snapshot, error } = context;
  if (!visible && !policy.inBackground) return false;
  const base = visible ? policy.every : Math.max(policy.every, PRINTER_POLL_MS.background);
  if (error) {
    if (error instanceof BridgeError) {
      // A refused token stays refused: the next try comes with new settings (their revision is in the query key).
      if (error.kind === 'unauthorized' || error.kind === 'forbidden') return false;
      if (error.kind === 'unsupported_version' || error.kind === 'invalid_response') {
        return Math.max(base, PRINTER_POLL_MS.unreadable);
      }
    }
    return Math.max(base, PRINTER_POLL_MS.bridgeAway);
  }
  if (snapshot && !snapshot.connection.reachable) return Math.max(base, PRINTER_POLL_MS.printerAway);
  return base;
}

// --- Tones -----------------------------------------------------------------------------------------------------

/** Colour of a machine light: the component maps it to a class. */
export type Tone = 'accent' | 'ok' | 'warn' | 'bad' | 'ink' | 'muted';

export interface Light {
  tone: Tone;
  /** The dot pulses (something runs right now). */
  live: boolean;
}

export const STATE_LIGHT: Record<PrinterState, Light> = {
  idle: { tone: 'ink', live: false },
  preparing: { tone: 'accent', live: true },
  printing: { tone: 'accent', live: true },
  paused: { tone: 'warn', live: false },
  finished: { tone: 'ok', live: false },
  failed: { tone: 'bad', live: false },
  unknown: { tone: 'muted', live: false },
};

/** The printer works on a print (the job's progress and remaining time mean something). */
export const isWorking = (state: PrinterState): boolean =>
  state === 'preparing' || state === 'printing' || state === 'paused';

// --- What the printer is doing (`stage`) -----------------------------------------------------------------------

const isKnownStage = (name: string): name is PrinterStageName =>
  (PRINTER_STAGES as readonly string[]).includes(name);

/** Stages that say no more than the state: between prints, and the print itself. */
const PLAIN_STAGES: ReadonlySet<string> = new Set<PrinterStageName>(['none', 'printing']);

/**
 * The stage in words beside the phase ("Levelling the bed", "Purifying the chamber air" …): this app's words for the
 * names it knows, "Unknown stage (n)" for an `unknown` one, the bridge's own label (in the language the app asked for)
 * for a name a newer bridge added; `null` without a stage (an older bridge) and for one that says no more than the
 * state (`none`, `printing`).
 */
export function stageText(stage: PrinterSnapshot['stage'], t: Messages, lang: Language): string | null {
  if (!stage || PLAIN_STAGES.has(stage.name)) return null;
  const unknown = t.printer.stageUnknown(formatNumber(stage.code, lang));
  if (!isKnownStage(stage.name)) return stage.label.trim() || unknown;
  return stage.name === 'unknown' ? unknown : t.printer.stage[stage.name];
}

/** The phases the job card names: the bridge's `PRINTER_PHASES` without `idle` and `unknown` (the state says those). */
export const SHOWN_PHASES = ['preparing', 'printing', 'changing_filament', 'finishing', 'paused'] as const;
export type ShownPhase = (typeof SHOWN_PHASES)[number];

const isShownPhase = (phase: string | undefined): phase is ShownPhase =>
  (SHOWN_PHASES as readonly (string | undefined)[]).includes(phase);

export interface PhaseView {
  /** What the printer does within the print; `null` while it works on none (idle, finished, failed, unknown). */
  phase: ShownPhase | null;
  /** The word in the state's brackets: the phase while it works ("Almost done"), the state otherwise. */
  word: string;
  /** The stage beside it (`stageText`); `null` when it says no more than the word. */
  detail: string | null;
  /** The progress and the time left mean something: not while it prepares, and not while it finishes – the printer
   * still says 64 % while it purifies the chamber air after the last layer. */
  figures: boolean;
}

/**
 * The state of the job card from the printer's phase (`stage.phase`; owner's variant C of 2026-12-19, as the touch
 * panel's `phaseView`): `[preparing]`, `[printing]`, `[changing filament]`, `[almost done]` (the air purification
 * after the last layer), `[paused]`, each with the stage beside it. Paused is paused whatever stage it keeps; a bridge
 * without `phase`, an `idle`, `unknown` or a phase a newer bridge added fall back on the state.
 */
export function phaseView(
  snapshot: Pick<PrinterSnapshot, 'state' | 'stage'>,
  t: Messages,
  lang: Language,
): PhaseView {
  const { state, stage } = snapshot;
  if (!isWorking(state)) return { phase: null, word: t.printer.state[state], detail: null, figures: true };
  const reported = stage?.phase;
  const phase: ShownPhase =
    state === 'paused'
      ? 'paused'
      : isShownPhase(reported) && reported !== 'paused'
        ? reported
        : state === 'preparing'
          ? 'preparing'
          : 'printing';
  const word = t.printer.phase[phase];
  const detail = stageText(stage, t, lang);
  return {
    phase,
    word,
    // "Changing filament · Changing filament" says it twice.
    detail: detail !== null && detail.toLowerCase() !== word.toLowerCase() ? detail : null,
    figures: phase !== 'preparing' && phase !== 'finishing',
  };
}

// --- Fans and firmware -----------------------------------------------------------------------------------------

/** The fans the details show, in their order; each value `null` while the printer does not say. */
export function fanRows(
  fans: PrinterSnapshot['fans'],
  t: Messages,
  lang: Language,
): { label: string; value: string | null }[] {
  if (!fans) return [];
  const value = (percent: number | null) => percentText(percent, t, lang);
  return [
    { label: t.printer.fans.partCooling, value: value(fans.part_cooling_percent) },
    { label: t.printer.fans.chamber, value: value(fans.chamber_percent) },
    { label: t.printer.fans.heatbreak, value: value(fans.heatbreak_percent) },
  ];
}

/**
 * The printer's own camera checks as facts (`warn` the ones the warning is about), and the warning when a failed print
 * would go unnoticed (spaghetti detection off) or on by itself (its pause off). A switch the printer does not name is
 * left out; `null` when it names none, also from an older bridge.
 */
export function cameraChecks(
  checks: PrinterSnapshot['camera_checks'],
  t: Messages,
): { facts: { text: string; warn: boolean }[]; warning: string | null } | null {
  if (!checks) return null;
  const c = t.printer.cameraChecks;
  const word = checks.halt_print_sensitivity;
  const sensitivity = word === null ? '' : ` (${c.sensitivity[word] ?? word})`;
  const facts = [
    { name: c.spaghetti, on: checks.spaghetti_detector, watched: true },
    { name: c.pause, on: checks.print_halt, watched: true, suffix: sensitivity },
    { name: c.monitoring, on: checks.printing_monitor },
    { name: c.firstLayer, on: checks.first_layer_inspector },
    { name: c.plate, on: checks.buildplate_marker_detector },
  ].flatMap(({ name, on, watched = false, suffix = '' }) =>
    on === null ? [] : [{ text: c.fact(name, on) + (on ? suffix : ''), warn: watched && !on }],
  );
  if (facts.length === 0) return null;
  const warning =
    checks.spaghetti_detector === false ? c.detectionOff : checks.print_halt === false ? c.pauseOff : null;
  return { facts, warning };
}

/**
 * A quiet note when the printer runs another firmware than the one the bridge was tested with (`newer`, `older`);
 * `null` for the tested one, an unknown version, a status this app does not know and an older bridge.
 */
export function firmwareNote(
  check: PrinterSnapshot['firmware']['check'],
  t: Messages,
  lang: Language,
): string | null {
  const note =
    check?.status === 'newer'
      ? t.printer.firmwareCheck.newer
      : check?.status === 'older'
        ? t.printer.firmwareCheck.older
        : null;
  if (!check || !note) return null;
  return note(check.tested, formatShortDate(check.tested_on, lang));
}

// --- Values ----------------------------------------------------------------------------------------------------

/** "64%" / "64 %", or `null`. */
export function percentText(value: number | null | undefined, t: Messages, lang: Language): string | null {
  return value === null || value === undefined ? null : t.printer.percent(formatNumber(value, lang));
}

export interface TemperatureText {
  /** The current value as a figure, or the word for unknown. */
  main: string;
  known: boolean;
  /** What follows in a quieter tone: "/ 220 °C", "°C · off", "°C". */
  sub: string;
}

/** A temperature in whole degrees; `null` (no such sensor reported) counts as unknown. */
export function temperatureText(temp: Temperature | null, t: Messages, lang: Language): TemperatureText {
  const degrees = (value: number) => formatNumber(Math.round(value), lang);
  const target = temp?.target ?? null;
  const sub =
    target === null
      ? t.printer.degrees
      : target === 0
        ? t.printer.heaterOff
        : t.printer.targetDegrees(degrees(target));
  if (temp?.current === null || temp?.current === undefined) {
    return { main: t.printer.unknown, known: false, sub: target === null ? '' : sub };
  }
  return { main: degrees(temp.current), known: true, sub };
}

export function remainingText(job: PrinterJob | null, lang: Language): string | null {
  return job?.remaining_minutes === null || job?.remaining_minutes === undefined
    ? null
    : formatMinutes(job.remaining_minutes, lang);
}

/** The printer runs a print right now (not paused): the accent belongs to it. */
export const isRunning = (state: PrinterState): boolean => state === 'preparing' || state === 'printing';

/**
 * When the print ends, from the time of the snapshot and the printer's estimate; only while it runs (paused, the
 * end moves with every minute).
 */
export function finishTime(snapshot: PrinterSnapshot, now = new Date()): string | null {
  const minutes = snapshot.job?.remaining_minutes;
  if (!isRunning(snapshot.state) || minutes === null || minutes === undefined) return null;
  const base = new Date(snapshot.generated_at).getTime();
  if (Number.isNaN(base)) return null;
  return formatClock(new Date(base + minutes * 60_000).toISOString(), now);
}

/** "141 / 220"; an unknown half as a dash; `null` when neither is known. */
export function layerText(job: PrinterJob | null, t: Messages, lang: Language): string | null {
  const current = job?.layer_current ?? null;
  const total = job?.layer_total ?? null;
  if (current === null && total === null) return null;
  const part = (value: number | null) => (value === null ? t.printer.dash : formatNumber(value, lang));
  return t.printer.layers(part(current), part(total));
}

// --- AMS and spools --------------------------------------------------------------------------------------------

/** At or below this the remaining amount shows in red. */
export const LOW_FILAMENT_PERCENT = 10;

/** The letter of a unit as the printer names it: the first AMS is A. */
export const unitLetter = (unitId: number): string => String.fromCharCode(65 + (unitId % 26));

/** "A1" … "A4": unit letter and slot, counted from 1 as on the printer. */
export const slotName = (unitId: number, slot: number): string => `${unitLetter(unitId)}${slot + 1}`;

/** "AMS" alone, "AMS A", "AMS B" with several. */
export function unitName(unit: AmsUnit, unitCount: number, t: Messages): string {
  return unitCount > 1 ? t.printer.amsUnit(unitLetter(unit.id)) : t.printer.ams;
}

/** "Humidity 18% · 24 °C", with unknown values named; while the unit dries the humidity alone (`dryingView` says the
 * run's temperature). */
export function unitClimate(unit: AmsUnit, t: Messages, lang: Language): string {
  const humidity =
    unit.humidity_percent === null
      ? t.printer.humidityUnknown
      : t.printer.humidity(t.printer.percent(formatNumber(Math.round(unit.humidity_percent), lang)));
  if (unit.temperature === null || unit.drying?.active === true) return humidity;
  return `${humidity} · ${formatNumber(Math.round(unit.temperature), lang)} ${t.printer.degrees}`;
}

export interface DryingView {
  /** The filament and the set temperature: "PETG 65 °C"; `null` when the unit names neither. */
  setting: string | null;
  /** "11 h 25 min left"; `null` when the minutes are not known. */
  left: string | null;
}

/**
 * The drying run of an AMS unit (AP-46, `drying` of the unit), or `null` while it does not dry (also an older bridge).
 * The reason codes are never shown, and the humidity level is no limit (bruno-bridge docs/ARCHITECTURE.md, "AMS
 * drying and humidity"); as the touch panel's `dryingView`.
 */
export function dryingView(unit: AmsUnit, t: Messages, lang: Language): DryingView | null {
  const drying = unit.drying;
  if (!drying?.active) return null;
  const parts: string[] = [];
  const filament = drying.filament?.trim();
  if (filament) parts.push(filament);
  if (drying.temperature_c !== null) {
    parts.push(`${formatNumber(Math.round(drying.temperature_c), lang)} ${t.printer.degrees}`);
  }
  const minutes = drying.remaining_minutes;
  return {
    setting: parts.length > 0 ? parts.join(' ') : null,
    left: minutes !== null && minutes > 0 ? t.printer.dryingLeft(formatMinutes(minutes, lang)) : null,
  };
}

export interface FilamentView {
  /** `reading`: the AMS reads the spool's tag (after an insert); until it ends the filament fields say nothing. */
  kind: 'filament' | 'empty' | 'unknown' | 'reading';
  /** Name of the filament, or what the position holds. */
  title: string;
  /** Material, when the name does not say it already. */
  material: string | null;
  /** CSS colour of the swatch; `null` draws it as unknown (empty slots draw the empty spool). */
  color: string | null;
  /** The colour in words for people who do not see the swatch. */
  colorText: string;
  /** "80% left", "Remaining unknown" … */
  remain: string | null;
  low: boolean;
  /** The printer feeds from here right now. */
  active: boolean;
}

/** An AMS slot or the external spool as the view shows it. */
export function filamentView(spool: AmsTray | ExternalSpool, t: Messages, lang: Language): FilamentView {
  const p = t.printer;
  const active = spool.in_use;
  if (spool.present === false) {
    return {
      kind: 'empty',
      title: p.slotEmpty,
      material: null,
      color: null,
      colorText: p.noSpool,
      remain: null,
      low: false,
      active,
    };
  }
  if ('reading' in spool && spool.reading === true) {
    return {
      kind: 'reading',
      title: p.slotReading,
      material: null,
      color: null,
      colorText: p.colorUnknown,
      remain: null,
      low: false,
      active,
    };
  }
  if (spool.present === null) {
    return {
      kind: 'unknown',
      title: p.slotUnknown,
      material: null,
      color: null,
      colorText: p.colorUnknown,
      remain: null,
      low: false,
      active,
    };
  }
  const title = spool.name ?? spool.material ?? p.filamentUnknown;
  const material =
    spool.material && spool.name && !spool.name.toLowerCase().includes(spool.material.toLowerCase())
      ? spool.material
      : null;
  // A third-party spool never has a Bambu RFID tag, so the printer never knows what is left on it: no line at all
  // (what is left comes from the inventory, by its NFC tag).
  const remain =
    spool.remain_percent === null
      ? spool.bambu_spool === false
        ? null
        : p.remainUnknown
      : p.remain(p.percent(formatNumber(spool.remain_percent, lang)));
  return {
    kind: 'filament',
    title,
    material,
    color: spool.color_hex,
    colorText: spool.color_hex === null ? p.colorUnknown : p.color(spool.color_hex),
    remain,
    low: spool.remain_percent !== null && spool.remain_percent <= LOW_FILAMENT_PERCENT,
    active,
  };
}

// --- Plate -----------------------------------------------------------------------------------------------------

export const PLATE_LIGHT: Record<PlateInfo['state'], Light> = {
  clear: { tone: 'ok', live: false },
  occupied: { tone: 'warn', live: false },
  unknown: { tone: 'muted', live: false },
};

// --- Navigation ------------------------------------------------------------------------------------------------

export interface NavPrinter {
  light: Light;
  /** "64%" while a print runs or is paused, else `null`. */
  progress: string | null;
  /** The whole state in words, for screen readers and the tooltip. */
  label: string;
  /** Worth a dot on the phone's tab: something runs, or something is wrong. */
  notable: boolean;
}

/**
 * What the printer's navigation entry shows: the bridge's status, and the printer's once the bridge answers.
 * `poweredOff`: the smart plug says the printer has no power (lib/plug.ts, `printerPoweredOff`) – a quiet "off",
 * not the alarm of a printer out of reach.
 */
export function navPrinter(
  status: BridgeStatus,
  snapshot: PrinterSnapshot | undefined,
  t: Messages,
  lang: Language,
  poweredOff = false,
): NavPrinter {
  const bridgeWord = t.bridge.statusLabel(t.bridge.status[status]);
  if (status !== 'connected' || !snapshot) {
    const light: Light =
      status === 'connected'
        ? { tone: 'ok', live: false }
        : status === 'token' || status === 'unreachable'
          ? { tone: 'bad', live: false }
          : { tone: 'muted', live: status === 'checking' };
    return { light, progress: null, label: bridgeWord, notable: light.tone === 'bad' };
  }
  if (!snapshot.connection.reachable && poweredOff) {
    return {
      light: { tone: 'muted', live: false },
      progress: null,
      label: t.plug.printerOffShort,
      notable: false,
    };
  }
  if (!snapshot.connection.reachable) {
    return {
      light: { tone: 'bad', live: false },
      progress: null,
      label: t.printer.printerAwayShort,
      notable: true,
    };
  }
  const light =
    snapshot.state === 'idle' ? { tone: 'ok' as const, live: false } : STATE_LIGHT[snapshot.state];
  // While it prepares or finishes the printer's percentage means nothing (`phaseView`): the phase instead.
  const phase = phaseView(snapshot, t, lang);
  const progress =
    isWorking(snapshot.state) && phase.figures ? percentText(snapshot.job?.progress_percent, t, lang) : null;
  const state = phase.word;
  return {
    light,
    progress,
    label: progress ? `${t.printer.title}: ${state}, ${progress}` : `${t.printer.title}: ${state}`,
    notable: light.tone !== 'ok' && light.tone !== 'ink',
  };
}

/** The bridge's status as the printer snapshot tells it (the light in the printer view's header). */
export function statusFromPrinter(
  configured: boolean,
  snapshot: PrinterSnapshot | undefined,
  error: unknown,
): BridgeStatus {
  if (!configured) return 'unconfigured';
  if (error) {
    // It answers, in a version this app cannot read: connected all the same.
    if (error instanceof BridgeError && error.kind === 'unsupported_version') return 'connected';
    if (error instanceof BridgeError && (error.kind === 'unauthorized' || error.kind === 'forbidden')) {
      return 'token';
    }
    return 'unreachable';
  }
  return snapshot ? 'connected' : 'checking';
}
