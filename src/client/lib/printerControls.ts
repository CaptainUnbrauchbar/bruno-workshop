// When the printer view offers which control (to-do `app-printer-controls`), DOM-free: the rules of the bridge's
// control (`bruno-bridge`, `src/services/printer/control.ts`) read from the snapshot, so that a button is enabled
// only when the bridge would take the command. The bridge still decides; its refusal shows with its own message.
//
// - Every command needs the printer in sight: connected and a status report since the connection, at most
//   `REPORT_FRESH_MS` old (`reportIsFresh` there). Here both times come from the snapshot (the bridge's clock).
// - Pause: printing or preparing. Resume: paused. Stop and speed: preparing, printing or paused. Light: any state.
// - Speed and light need the fields `speed_level` and `chamber_light` of the snapshot: a bridge without them gets
//   neither control.

import type { BridgeJob, PrinterSnapshot } from '../../shared/bridge';
import type { SpeedLevel } from '../../shared/printer';
import { isRunning, isWorking } from './printer';

/** How old the printer's last report may be for a command (bridge `REPORT_STALE_MS`). */
export const REPORT_FRESH_MS = 10_000;

/** The bridge would send a command to the printer now, judged by the snapshot. */
export function printerInSight(snapshot: PrinterSnapshot): boolean {
  const { reachable, since, last_report_at } = snapshot.connection;
  if (!reachable || last_report_at === null || snapshot.state === 'unknown') return false;
  const report = Date.parse(last_report_at);
  const generated = Date.parse(snapshot.generated_at);
  if (Number.isNaN(report) || Number.isNaN(generated)) return false;
  const connected = since === null ? -Infinity : Date.parse(since);
  return report >= connected && generated - report <= REPORT_FRESH_MS;
}

export type PrinterCommand = 'pause' | 'resume' | 'stop' | 'speed' | 'light';

export interface PrinterControlState {
  /** The printer works on a print: pause or resume, stop and speed are shown. */
  print: boolean;
  /** Paused: resume is offered instead of pause. */
  paused: boolean;
  /** Whether each command may be sent now. */
  enabled: Record<PrinterCommand, boolean>;
  /** The level the printer reports; `null` unknown; `undefined`: the bridge does not report it (no speed control). */
  speedLevel: SpeedLevel | null | undefined;
  /** The chamber light; `null` unknown; `undefined`: the bridge does not report it (no light control). */
  chamberLight: boolean | null | undefined;
  /** Why everything is off, when it is: the bridge does not answer, or it does not see the printer. */
  blocked: 'bridge' | 'printer' | null;
}

export interface ControlContext {
  /** The bridge answered the last call for the snapshot. */
  bridgeAnswers: boolean;
  /** A command (or another printer action) is on its way: one at a time. */
  busy: boolean;
}

/** What the printer view offers for this snapshot. */
export function printerControlState(snapshot: PrinterSnapshot, context: ControlContext): PrinterControlState {
  const { state } = snapshot;
  const blocked = !context.bridgeAnswers ? 'bridge' : printerInSight(snapshot) ? null : 'printer';
  const ready = blocked === null && !context.busy;
  const working = isWorking(state);
  const speedLevel = snapshot.speed_level;
  const chamberLight = snapshot.chamber_light;
  return {
    print: working,
    paused: state === 'paused',
    enabled: {
      pause: ready && isRunning(state),
      resume: ready && state === 'paused',
      stop: ready && working,
      speed: ready && working && speedLevel !== undefined,
      light: ready && chamberLight !== undefined,
    },
    speedLevel,
    chamberLight,
    blocked,
  };
}

/** The light after a tap: the other state; an unknown light is switched on. */
export function nextLight(current: boolean | null | undefined): boolean {
  return current !== true;
}

/**
 * The name the bridge gives a queue job's file on the printer's stick, `bonzai-<job id>-<stem>.gcode.3mf` (bridge
 * `adapters/printer/ftps.ts`); the printer reports it as the print's name, with or without the extension.
 */
const QUEUE_FILE_ON_STICK = /^bonzai-(\d+)-./;

/** The id of the queue job a print of the printer is, read from its name; `null` for a print of no queue job. */
export function queueJobIdOfPrint(name: string | null | undefined): number | null {
  const id = name ? QUEUE_FILE_ON_STICK.exec(name)?.[1] : undefined;
  return id === undefined ? null : Number(id);
}

/**
 * The name the stop confirmation gives the print. The printer reports the file on its stick, which for a job of
 * the bridge's queue carries a technical prefix: that job's file as the queue shows it – but only when the queue
 * data holds the job whose id the printer's name carries, so a queue fetched earlier, or not at all, can never name
 * another print. Otherwise the printer's own name, if any.
 */
export function printName(
  snapshot: PrinterSnapshot,
  jobs: readonly Pick<BridgeJob, 'id' | 'filename'>[] | undefined,
): string | null {
  const printer = snapshot.job?.name ?? null;
  const id = queueJobIdOfPrint(printer);
  const queued = id === null ? undefined : jobs?.find((job) => job.id === id);
  return queued?.filename ?? printer;
}
