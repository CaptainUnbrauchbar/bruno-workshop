// The run-out prompt of a release (to-do `release-runout-prompt`, owner 2026-12-19), DOM-free: every release asks
// the bridge with `acknowledge_runout: false`; a job expected to empty the spool in one of its slots – counting the
// jobs before it on the same slot – comes back as a 409 with the forecast (`BridgeError.runout`). The app then asks
// the person once more and, when they confirm, sends the same release with `acknowledge_runout: true`; Cancel leaves
// the job on hold. The forecast never blocks: an empty spool is swapped during the print. A bridge from before the
// prompt refuses the unknown field (400); `bridgeApi.releaseJob` then releases again without it, as before.
// The bridge keeps a reserve of 20 g (owner, 2026-12-19): a spool that holds with less than that to spare comes with
// `tight: true` and is worded as tight, not as running out.

import type {
  AmsTray,
  BridgeFilamentTarget,
  BridgeRunoutForecast,
  ExternalSpool,
  PrinterSnapshot,
} from '../../shared/bridge';
import type { Language } from '../../shared/i18n/core';
import { EXTERNAL_SLOT, FILAMENT_COLOR_HEX } from '../../shared/printer';
import { BridgeError } from '../api/bridge';
import type { Messages } from '../i18n';
import { jobWeightText } from './bridgeQueue';
import { slotLabel } from './slots';

/** The forecast of a release refused for the run-out prompt (409 with `runout`); `null` for any other answer. */
export function runoutRefusal(error: unknown): BridgeRunoutForecast[] | null {
  if (!(error instanceof BridgeError) || error.status !== 409) return null;
  return error.runout && error.runout.length > 0 ? error.runout : null;
}

/** The answer of a release with the prompt: released (the bridge's answer), or the person cancelled. */
export type RunoutRelease<T> = { released: true; value: T } | { released: false };

/**
 * Releases with the run-out prompt: first with `acknowledge = false`; a refusal with a forecast asks the person
 * (`ask`, resolved `true` for "Release anyway"), then the same release goes again with `acknowledge = true`. Every
 * other refusal – also one of the confirmed release – is thrown as before.
 */
export async function releaseWithRunoutPrompt<T>(
  release: (acknowledge: boolean) => Promise<T>,
  ask: (runout: BridgeRunoutForecast[]) => Promise<boolean>,
): Promise<RunoutRelease<T>> {
  try {
    return { released: true, value: await release(false) };
  } catch (error) {
    const runout = runoutRefusal(error);
    if (!runout) throw error;
    if (!(await ask(runout))) return { released: false };
    return { released: true, value: await release(true) };
  }
}

/** The title of the prompt: a run-out, or – when every spool named is only tight – that a spool gets tight. */
export function runoutTitle(runout: readonly BridgeRunoutForecast[], t: Messages): string {
  const texts = t.bridgeQueue.runout;
  return runout.length > 0 && runout.every((forecast) => forecast.tight === true)
    ? texts.titleTight
    : texts.title;
}

/** One spool of the prompt: its text and the colour of the spool in the slot (`null` when not reported). */
export interface RunoutLine {
  key: string;
  text: string;
  color: string | null;
}

/** What the printer reports in the slot of `target`, from the snapshot the printer page already holds. */
function slotFilament(
  target: BridgeFilamentTarget,
  snapshot: PrinterSnapshot | null | undefined,
): AmsTray | ExternalSpool | null {
  if (!snapshot) return null;
  if (target.kind === 'external') return snapshot.external_spool;
  return (
    snapshot.ams.find((unit) => unit.id === target.unit)?.trays.find((tray) => tray.slot === target.slot) ??
    null
  );
}

/**
 * The lines of the prompt, one per spool, worded as on the touch panel: the slot (`A3`, `HT1`, `External`), the
 * filament there (the name the slot reports, else its material), what is left and what the queue up to this job
 * takes from it – the queue's wording when jobs before it take from it too, else the job's own –, that it is only
 * tight where it is, a Bambu spool's own estimate marked; grams with the language's decimal comma.
 */
export function runoutLines(
  runout: readonly BridgeRunoutForecast[],
  snapshot: PrinterSnapshot | null | undefined,
  t: Messages,
  lang: Language,
): RunoutLine[] {
  const texts = t.bridgeQueue.runout;
  return runout.map((forecast) => {
    const { target } = forecast;
    const address =
      target.kind === 'external' ? EXTERNAL_SLOT : { ams_id: target.unit, tray_id: target.slot };
    const slot = slotLabel(address, t);
    const tray = slotFilament(target, snapshot);
    const filament = tray?.name?.trim() || tray?.material?.trim() || t.printer.unknown;
    const left = jobWeightText(forecast.remaining_grams, lang) ?? '';
    const needed = jobWeightText(forecast.needed_grams + forecast.ahead_grams, lang) ?? '';
    const words = texts.line(slot, filament, left, needed, forecast.ahead_grams > 0);
    const line = forecast.tight === true ? `${words} – ${texts.tight}` : words;
    const hex = tray?.color_hex?.toUpperCase() ?? null;
    return {
      key: `${address.ams_id}/${address.tray_id}`,
      text: forecast.estimated ? `${line} (${texts.estimated})` : line,
      color: hex !== null && FILAMENT_COLOR_HEX.test(hex) ? hex : null,
    };
  });
}
