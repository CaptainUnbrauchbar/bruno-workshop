// A run-out in the filament bookings of a finished print, as the request's page says it, DOM-free: at which layer the
// filament ran out and how long the print waited, which part a booking covers, what "the spool was empty" corrected,
// and whether that question is still open.

import type { MachineRunout, MachineUsage } from '../../shared/bridgeChannel';
import { formatNumber, type Language } from '../../shared/i18n/core';
import { slotCode } from '../../shared/printer';
import type { Messages } from '../i18n';
import { formatMinutes } from './format';

type Usage = Pick<MachineUsage, 'job_id' | 'span' | 'runout'>;

/** "Layer 1–142", or "0–62 %" for a print whose layers are not known. */
export function spanText(span: NonNullable<MachineUsage['span']>, t: Messages, lang: Language): string {
  const { from_layer: from, to_layer: to } = span;
  if (from !== null && to !== null && to > from) {
    return t.runoutNow.layers(formatNumber(from + 1, lang), formatNumber(to, lang));
  }
  return `${formatNumber(Math.round(span.from_percent), lang)}–${formatNumber(Math.round(span.to_percent), lang)}\u00a0%`;
}

/** One line per run-out of a print: where, and how long it waited or that the printer went on by itself. */
export function runoutHistory(jobId: number, usage: readonly Usage[], t: Messages, lang: Language): string[] {
  const r = t.runoutNow;
  return usage
    .filter((entry) => entry.job_id === jobId)
    .map((entry) => entry.runout)
    .filter((runout): runout is MachineRunout => runout !== null)
    .map((runout) => {
      const layer = runout.layer !== null ? formatNumber(runout.layer, lang) : null;
      const next = runout.went_on_from ? slotCode(runout.went_on_from) : null;
      if (next !== null && runout.waited_seconds === 0) return r.ranOutWentOn(layer, next);
      const waited = runout.waited_seconds ? formatMinutes(Math.max(1, runout.waited_seconds / 60)) : null;
      return r.ranOut(layer, waited);
    });
}

/**
 * "Was empty: 44 g left corrected to 0 g", or that a person set its weight since, so that nothing is corrected; `null`:
 * not empty, or nobody answered yet.
 */
export function bookingRunoutFact(
  usage: Pick<MachineUsage, 'runout'>,
  t: Messages,
  lang: Language,
): string | null {
  const { runout } = usage;
  if (!runout || runout.empty === false) return null;
  const r = t.runoutNow;
  if (runout.weight_changed) return runout.empty ? `${r.correctedNone}. ${r.weightChanged}` : r.weightChanged;
  if (runout.empty === null) return null;
  const corrected = runout.corrected_g;
  return corrected !== null && corrected > 0 ? r.corrected(formatNumber(corrected, lang)) : r.correctedNone;
}

/** What the inventory still has on the spool, in whole grams, while the question is open; `null`: nothing to ask. */
export function bookingRunoutQuestion(usage: Pick<MachineUsage, 'runout'>, lang: Language): string | null {
  const left = usage.runout?.left_g ?? null;
  return left === null ? null : formatNumber(left < 1 ? left : Math.round(left), lang);
}
