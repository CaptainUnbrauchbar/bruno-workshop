// The run-out of the print that runs, as the printer page says it (to-do `print-multi-spool-runout`), DOM-free: which
// slot is empty, whether the print waits, what goes on instead, the question about the old spool, and a spool of the
// same filament in another slot. That one is told without a button: how the printer goes on from it was never seen
// (bridge `docs/PRINTER_TESTS.md`). The forecast before a start is another thing (lib/runoutPrompt.ts).

import type { BridgeRunout, BridgeRunoutSpool } from '../../shared/bridge';
import { formatNumber, type Language } from '../../shared/i18n/core';
import type { Messages } from '../i18n';
import { formatClock } from './format';
import { gramsText, isExternalSlot, slotLabel, swatchColor, withInventoryWeight } from './slots';

export interface RunoutLine {
  title: string;
  hint: string;
}

export interface RunoutView {
  /** `warn`: something is to do; `ok`: a fitting spool is in; `quiet`: the print goes on. */
  tone: 'warn' | 'ok' | 'quiet';
  /** The state word while the print waits for a spool ("out of filament"), else `null`: the printer's phase. */
  word: string | null;
  /** What happened; `null` while the print goes on from the same slot (only the question is left). */
  title: string | null;
  facts: string | null;
  ask: (RunoutLine & { kind: 'question' | 'answered' }) | null;
  /** The question itself, also once it is answered: "change" shows it again. */
  question: RunoutLine | null;
  choose: RunoutLine | null;
  other: (RunoutLine & { color: string | null }) | null;
  /** What to do next. */
  next: string | null;
  /** Why the resume is off, else `null`. */
  blocked: string | null;
  /** A spool sits in the slot: resume is the next step. */
  ready: boolean;
}

const spoolName = (
  spool: BridgeRunoutSpool | null,
  filament: { material: string | null } | null,
  t: Messages,
): string => spool?.name ?? filament?.material ?? t.printer.unknown;

/** The spool the question is about: "PLA Schwarz (F004)", because two spools may have the same name. */
export const spoolTitle = (name: string | null, code: string | null): string | null =>
  name !== null && code !== null ? `${name} (${code})` : (name ?? code);

const spoolGrams = (spool: BridgeRunoutSpool | null, t: Messages, lang: Language): string | null =>
  spool !== null && spool.quantity_g !== null ? gramsText({ quantity_g: spool.quantity_g }, t, lang) : null;

/** "44" – what the inventory keeps, in whole grams. */
const wholeGrams = (grams: number | null, lang: Language): string | null =>
  grams === null ? null : formatNumber(Math.round(grams), lang);

/** The run-out with the grams of the inventory (`spoolWeights`) for the spools the print can go on with. */
export function runoutWithWeights(runout: BridgeRunout, weights: ReadonlyMap<number, number>): BridgeRunout {
  const weighed = <T extends { spool: BridgeRunoutSpool | null }>(entry: T): T =>
    entry.spool ? { ...entry, spool: withInventoryWeight(entry.spool, weights) } : entry;
  return { ...runout, next: runout.next && weighed(runout.next), others: runout.others.map(weighed) };
}

export function runoutView(runout: BridgeRunout, t: Messages, lang: Language): RunoutView {
  const r = t.runoutNow;
  const slot = slotLabel(runout.slot, t);
  const { next, waiting } = runout;
  // On the holder nobody pushes a spool in, and no sensor says that one is on it.
  const holder = isExternalSlot(runout.slot);
  const waitsForSpool = waiting && next === null && runout.slot_present !== true;
  const since = r.since(formatClock(runout.ran_out_at));
  const before = runout.spool?.color_name ?? null;

  let tone: RunoutView['tone'] = waiting ? 'warn' : 'quiet';
  let title: string | null = null;
  let facts: string | null = null;
  if (next?.by_itself) {
    title = r.goesOn(slot, slotLabel(next.slot, t));
    facts = [spoolName(next.spool, runout.filament, t), spoolGrams(next.spool, t, lang)]
      .filter(Boolean)
      .join(' · ');
  } else if (waiting && next) {
    title = r.ready(slot, spoolName(next.spool, null, t));
    if (next.same_color !== false) tone = 'ok';
    const color = next.spool?.color_name ?? null;
    const other =
      color !== null && before !== null
        ? runout.layer !== null
          ? r.otherColorFrom(formatNumber(runout.layer + 1, lang), color, before)
          : r.otherColor(color, before)
        : r.otherColorPlain;
    const match = next.same_color === null ? null : next.same_color ? r.sameColor : other;
    facts = [spoolGrams(next.spool, t, lang), match].filter(Boolean).join(' · ') || null;
  } else if (waiting) {
    const name = spoolName(runout.spool, runout.filament, t);
    title =
      waitsForSpool || holder
        ? r.empty(slot, name)
        : runout.choose_spool
          ? r.inserted(slot)
          : r.back(slot, name);
    facts = since;
  }

  let ask: RunoutView['ask'] = null;
  let question: RunoutLine | null = null;
  if (runout.question) {
    // The spool that ran out, never the one that feeds now.
    const asked = spoolTitle(
      runout.spool?.name ?? runout.filament?.material ?? null,
      runout.spool?.code ?? null,
    );
    const left = runout.left_g !== null && runout.left_g > 0 ? wholeGrams(runout.left_g, lang) : null;
    question = { title: r.question(asked), hint: r.questionHint(left) };
    ask =
      runout.empty === null
        ? { kind: 'question', ...question }
        : runout.empty
          ? { kind: 'answered', title: r.wasEmpty(asked), hint: r.wasEmptyHint(left) }
          : { kind: 'answered', title: r.notEmpty(asked), hint: r.notEmptyHint };
  }

  const candidate = waitsForSpool ? runout.others[0] : undefined;
  let other: RunoutView['other'] = null;
  if (candidate) {
    const color = candidate.spool?.color_name ?? null;
    other = {
      title: [
        slotLabel(candidate.slot, t),
        spoolName(candidate.spool, candidate, t),
        spoolGrams(candidate.spool, t, lang),
      ]
        .filter(Boolean)
        .join(' · '),
      hint: candidate.same_color
        ? r.otherSame
        : color !== null && before !== null
          ? r.otherColor(color, before)
          : r.otherColorPlain,
      color: swatchColor(candidate.spool?.color_hex ?? candidate.color_hex),
    };
  }

  const insert = holder
    ? { anew: r.nextHolder, thisOrNew: r.nextOrOtherHolder }
    : { anew: r.next(slot), thisOrNew: r.nextOrOther(slot) };
  return {
    tone,
    word: waitsForSpool ? r.word : null,
    title,
    facts,
    ask,
    question,
    choose: runout.choose_spool
      ? { title: holder ? r.chooseHolder : r.choose(slot), hint: r.chooseHint }
      : null,
    other,
    next: waitsForSpool ? (other ? insert.thisOrNew : insert.anew) : null,
    blocked: runout.resume_blocked ? r.resumeBlocked(slot) : null,
    ready: waiting && !waitsForSpool,
  };
}

/** What the tile of an empty AMS slot says about the run-out: what it waits for, or which slot stands in. */
export function runoutSlotHint(
  runout: BridgeRunout | null,
  slot: { ams_id: number; tray_id: number },
  t: Messages,
): { waits: boolean; text: string } | null {
  if (!runout || runout.slot.ams_id !== slot.ams_id || runout.slot.tray_id !== slot.tray_id) return null;
  if (runout.slot_present === true) return null;
  if (runout.next?.by_itself) {
    return { waits: false, text: t.runoutNow.slotGoesOn(slotLabel(runout.next.slot, t)) };
  }
  if (!runout.waiting) return null;
  const { material = null, filament_id: id = null } = runout.filament ?? {};
  return { waits: true, text: material && id ? t.runoutNow.slotTakes(material, id) : t.runoutNow.slotWaits };
}

/**
 * Whether the run-out belongs to what the printer shows now: one that waits, but the print goes on already, is about
 * to change (its message comes a moment after the snapshot).
 */
export const runoutIsCurrent = (runout: BridgeRunout, paused: boolean): boolean => paused || !runout.waiting;
