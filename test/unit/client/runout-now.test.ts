// The run-out of the print that runs on the printer page, and in the bookings of a finished print.
import { describe, expect, it } from 'vitest';
import type { MachineRunout, MachineUsage } from '../../../src/shared/bridgeChannel';
import { BridgeRunoutStateSchema, type BridgeRunout } from '../../../src/shared/bridge';
import { isRunoutCode } from '../../../src/shared/printer';
import { isBridgeRunoutState } from '../../../src/client/api/bridge';
import {
  bookingRunoutFact,
  bookingRunoutQuestion,
  runoutHistory,
  spanText,
} from '../../../src/client/lib/bookingRunout';
import {
  runoutIsCurrent,
  runoutSlotHint,
  runoutView,
  runoutWithWeights,
} from '../../../src/client/lib/runoutNow';
import { DE, EN } from './messages';

const BLACK = {
  id: 12,
  name: 'PLA Schwarz',
  code: 'F004',
  material: 'PLA',
  color_name: 'Schwarz',
  color_hex: '#1C1C1C',
  quantity_g: 186,
};
const A2 = { ams_id: 0, tray_id: 1 };
const A4 = { ams_id: 0, tray_id: 3 };
const other = (same: boolean): BridgeRunout['others'][number] => ({
  slot: A4,
  material: 'PLA',
  color_hex: same ? '#1C1C1C' : '#0A5CA8',
  spool: same
    ? { ...BLACK, id: 31, quantity_g: 640 }
    : { ...BLACK, id: 32, name: 'PLA Blau', color_name: 'Blau', color_hex: '#0A5CA8', quantity_g: 640 },
  same_color: same,
});

const runout = (more: Partial<BridgeRunout> = {}): BridgeRunout => ({
  id: '7-0',
  job_id: 41,
  request_id: 3,
  slot: A2,
  ran_out_at: '2026-12-22T14:32:00Z',
  percent: 62,
  layer: 142,
  waiting: true,
  slot_present: false,
  resume_blocked: true,
  filament: { filament_id: 'GFL99', material: 'PLA', color_hex: '#1C1C1C' },
  spool: BLACK,
  left_g: 44,
  question: true,
  empty: null,
  next: null,
  choose_spool: false,
  others: [],
  ...more,
});
const german = (more?: Partial<BridgeRunout>) => runoutView(runout(more), DE, 'de');

describe("the grams from the app's own inventory", () => {
  it('stand on the spools to go on with; what the inventory does not know stays the bridge’s', () => {
    const seen = runout({
      next: { slot: A2, by_itself: false, spool: BLACK, same_color: true },
      others: [other(true), other(false)],
    });
    const shown = runoutWithWeights(
      seen,
      new Map([
        [12, 427],
        [31, 99],
      ]),
    );
    expect(shown.next!.spool).toEqual({ ...BLACK, quantity_g: 427 });
    expect(shown.others.map(({ spool }) => spool!.quantity_g)).toEqual([99, 640]);
    expect(runoutView(shown, EN, 'en').facts).toContain('427 g');
    // What is left after the print is the bridge's forecast.
    expect(shown.left_g).toBe(44);
    expect(runoutWithWeights(runout(), new Map([[12, 427]])).others).toEqual([]);
  });
});

describe('what the bridge says', () => {
  it('passes the guard and the schema, also when nothing ran out', () => {
    for (const state of [{ runout: null }, { runout: runout({ others: [other(true)] }) }]) {
      expect(isBridgeRunoutState(state)).toBe(true);
      expect(BridgeRunoutStateSchema.safeParse(state).success).toBe(true);
    }
    expect(isBridgeRunoutState({ type: 'runout', runout: runout() })).toBe(true);
  });

  it('refuses another shape', () => {
    expect(isBridgeRunoutState({})).toBe(false);
    expect(isBridgeRunoutState({ runout: { ...runout(), others: undefined } })).toBe(false);
    expect(isBridgeRunoutState({ runout: { ...runout(), slot: null } })).toBe(false);
    expect(isBridgeRunoutState({ runout: runout({ spool: { ...BLACK, code: 4 as never } }) })).toBe(false);
  });
});

describe('isRunoutCode', () => {
  it('knows the codes of the filament modules and of the printer', () => {
    for (const code of [0x0700_8011, 0x0701_801a, 0x1200_8011, 0x1800_801a, 0x2a00_8011, 0x0300_8004]) {
      expect(isRunoutCode(code)).toBe(true);
    }
    for (const code of [null, undefined, 0, 0x0700_8010, 0x0500_8011, 0x0300_8011]) {
      expect(isRunoutCode(code)).toBe(false);
    }
  });
});

describe('runoutView', () => {
  it('waits for a spool: the slot, the question, the next step, no resume', () => {
    const view = german();
    expect(view).toMatchObject({
      tone: 'warn',
      word: 'filament leer',
      title: 'A2 ist leer: PLA Schwarz',
      ask: {
        kind: 'question',
        title: 'War PLA Schwarz (F004) leer?',
        hint: 'Bei Nein bleiben 44\u00a0g im Inventar.',
      },
      choose: null,
      other: null,
      next: 'Neue Spule scannen und in A2 schieben, dann fortsetzen.',
      blocked: 'Fortsetzen geht, sobald in A2 eine Spule steckt.',
      ready: false,
    });
    expect(view.facts).toMatch(/^wartet seit \d{2}:\d{2}$|^wartet seit /);
    expect(runoutView(runout(), EN, 'en')).toMatchObject({
      word: 'out of filament',
      title: 'A2 is empty: PLA Schwarz',
      ask: { title: 'Was PLA Schwarz (F004) empty?', hint: 'No keeps 44\u00a0g in the inventory.' },
      blocked: 'Resume works as soon as a spool is in A2.',
    });
  });

  it('names a spool of the same filament in another slot, and its colour when that is another one', () => {
    expect(german({ others: [other(true), other(false)] })).toMatchObject({
      other: { title: 'A4 · PLA Schwarz · 640 g', hint: 'Gleiches Filament, gleiche Farbe' },
      next: 'Diese oder eine neue Spule scannen und in A2 schieben, dann fortsetzen.',
    });
    expect(german({ others: [other(false)] }).other).toEqual({
      title: 'A4 · PLA Blau · 640 g',
      hint: 'Andere Farbe: Blau statt Schwarz',
      color: '#0A5CA8',
    });
  });

  it('keeps the answer with what it does after the print', () => {
    expect(german({ empty: true }).ask).toEqual({
      kind: 'answered',
      title: 'PLA Schwarz (F004) war leer',
      hint: 'Nach dem Druck 0 g statt 44 g',
    });
    expect(german({ left_g: 0 }).ask?.hint).toBe('Ja setzt sie im Inventar auf 0\u00a0g.');
    expect(german({ empty: true, left_g: null }).ask?.hint).toBe('Nach dem Druck 0 g im Inventar');
    expect(german({ empty: false }).ask).toEqual({
      kind: 'answered',
      title: 'PLA Schwarz (F004) war nicht leer',
      hint: 'Der Rest bleibt im Inventar.',
    });
    expect(german({ question: false }).ask).toBeNull();
  });

  it('a fitting spool is in: resume comes next', () => {
    const next = {
      slot: A2,
      by_itself: false,
      spool: { ...BLACK, id: 31, quantity_g: 1000 },
      same_color: true,
    };
    expect(german({ slot_present: true, resume_blocked: false, next })).toMatchObject({
      tone: 'ok',
      word: null,
      title: 'Neue Spule in A2: PLA Schwarz',
      facts: '1.000 g · Material und Farbe passen',
      next: null,
      blocked: null,
      ready: true,
    });
  });

  it('asks about the spool that ran out, never about the one that feeds now', () => {
    const fresh = { ...BLACK, id: 31, name: 'PLA Neu', code: 'F011', quantity_g: 1000 };
    for (const by_itself of [true, false]) {
      const next = { slot: by_itself ? A4 : A2, by_itself, spool: fresh, same_color: true };
      const asked = german({ waiting: false, resume_blocked: false, next }).ask;
      expect(asked).toMatchObject({
        title: 'War PLA Schwarz (F004) leer?',
        hint: 'Bei Nein bleiben 44\u00a0g im Inventar.',
      });
    }
    expect(german({ spool: { ...BLACK, code: null } }).ask?.title).toBe('War PLA Schwarz leer?');
  });

  it('the external holder: a spool is put on it, not pushed in', () => {
    const holder = { slot: { ams_id: 255, tray_id: 254 }, slot_present: null, resume_blocked: false };
    expect(german(holder)).toMatchObject({
      title: 'Extern ist leer: PLA Schwarz',
      next: 'Neue Spule auf den Halter stecken, dann fortsetzen.',
    });
    expect(german({ ...holder, others: [other(true)] }).next).toBe(
      'Diese oder eine neue Spule auf den Halter stecken, dann fortsetzen.',
    );
    expect(german({ ...holder, empty: true, choose_spool: true })).toMatchObject({
      title: 'Extern ist leer: PLA Schwarz',
      choose: { title: 'Welche Spule steckt auf dem Halter?' },
    });
  });

  it('another colour is a hint, not a refusal', () => {
    const next = { slot: A2, by_itself: false, spool: other(false).spool, same_color: false };
    expect(german({ slot_present: true, resume_blocked: false, next })).toMatchObject({
      tone: 'warn',
      facts: '640 g · Andere Farbe: ab Schicht 143 Blau statt Schwarz',
      ready: true,
    });
  });

  it('a spool nobody named: which one is it', () => {
    expect(german({ slot_present: true, resume_blocked: false, choose_spool: true })).toMatchObject({
      word: null,
      title: 'Spule in A2 eingeschoben',
      choose: {
        title: 'Welche Spule steckt in A2?',
        hint: 'Ohne Auswahl bucht der Rest auf keine Spule.',
      },
      ready: true,
    });
  });

  it('the printer went on from another slot by itself: calm, nothing waits, the question stays', () => {
    const next = { slot: A4, by_itself: true, spool: other(true).spool, same_color: true };
    expect(german({ waiting: false, resume_blocked: false, next })).toMatchObject({
      tone: 'quiet',
      word: null,
      title: 'A2 leer, weiter aus A4',
      facts: 'PLA Schwarz · 640 g',
      ask: { kind: 'question' },
      next: null,
      blocked: null,
      ready: false,
    });
  });

  it('prints on from the new spool: only the question is left', () => {
    const next = { slot: A2, by_itself: false, spool: BLACK, same_color: true };
    expect(german({ waiting: false, slot_present: true, resume_blocked: false, next })).toMatchObject({
      tone: 'quiet',
      title: null,
      ask: { kind: 'question' },
    });
  });

  it('a slot the bridge does not know about blocks nothing', () => {
    expect(german({ slot_present: null, resume_blocked: false })).toMatchObject({
      word: 'filament leer',
      blocked: null,
      ready: false,
    });
  });
});

describe('runoutSlotHint', () => {
  it('says what the empty slot takes, and which one stands in', () => {
    expect(runoutSlotHint(runout(), A2, DE)).toEqual({ waits: true, text: 'nimmt PLA (GFL99)' });
    expect(runoutSlotHint(runout({ filament: null }), A2, DE)).toEqual({
      waits: true,
      text: 'wartet auf eine Spule',
    });
    const next = { slot: A4, by_itself: true, spool: null, same_color: null };
    expect(runoutSlotHint(runout({ waiting: false, next }), A2, DE)).toEqual({
      waits: false,
      text: 'weiter aus A4',
    });
  });

  it('is silent for another slot, a full one, and without a run-out', () => {
    expect(runoutSlotHint(runout(), A4, DE)).toBeNull();
    expect(runoutSlotHint(runout({ slot_present: true }), A2, DE)).toBeNull();
    expect(runoutSlotHint(null, A2, DE)).toBeNull();
  });
});

describe('runoutIsCurrent', () => {
  it('drops a waiting one once the print goes on', () => {
    expect(runoutIsCurrent(runout(), true)).toBe(true);
    expect(runoutIsCurrent(runout(), false)).toBe(false);
    expect(runoutIsCurrent(runout({ waiting: false }), false)).toBe(true);
  });
});

describe('the bookings of a finished print', () => {
  const span = { from_percent: 0, to_percent: 62, from_layer: 0, to_layer: 142 };
  const ended = (more: Partial<MachineRunout> = {}): MachineRunout => ({
    occurred_at: '2026-12-22T14:32:00Z',
    percent: 62,
    layer: 142,
    waited_seconds: 3300,
    went_on_from: null,
    empty: null,
    corrected_g: null,
    answered: null,
    weight_changed: false,
    left_g: 44,
    ...more,
  });
  const usage = (more: Partial<MachineRunout> = {}): Pick<MachineUsage, 'job_id' | 'span' | 'runout'> => ({
    job_id: 41,
    span,
    runout: ended(more),
  });

  it('says the part in layers, or in percent when the layers are not known', () => {
    expect(spanText(span, DE, 'de')).toBe('Schicht 1–142');
    expect(spanText({ ...span, from_percent: 61.7, to_percent: 100, from_layer: null }, DE, 'de')).toBe(
      '62–100\u00a0%',
    );
  });

  it('says where the filament ran out and what happened then, for this print only', () => {
    const lines = (more?: Partial<MachineRunout>) => runoutHistory(41, [usage(more)], DE, 'de');
    expect(lines()).toEqual(['Filament leer bei Schicht 142, 55 min gewartet']);
    expect(lines({ waited_seconds: null })).toEqual(['Filament leer bei Schicht 142']);
    // The slot was empty early, a new spool fed on: the print never waited.
    expect(lines({ waited_seconds: 0 })).toEqual(['Filament leer bei Schicht 142']);
    expect(lines({ waited_seconds: 0, went_on_from: A4 })).toEqual([
      'Filament leer bei Schicht 142, von selbst weiter aus A4',
    ]);
    expect(lines({ layer: null, waited_seconds: 20 })).toEqual(['Filament leer, 1 min gewartet']);
    expect(runoutHistory(42, [usage()], DE, 'de')).toEqual([]);
    expect(runoutHistory(41, [usage()], EN, 'en')).toEqual(['Out of filament at layer 142, waited 55 min']);
  });

  it('asks while the question is open, and says what an answer corrected', () => {
    expect(bookingRunoutQuestion(usage(), 'de')).toBe('44');
    expect(bookingRunoutQuestion(usage({ left_g: 44.94 }), 'de')).toBe('45');
    expect(bookingRunoutQuestion(usage({ left_g: 0.4 }), 'de')).toBe('0,4');
    expect(DE.runoutNow.questionLeft('45')).toBe(
      'Im Inventar stehen noch 45\u00a0g. Ja setzt sie auf 0\u00a0g.',
    );
    expect(bookingRunoutQuestion(usage({ left_g: null }), 'de')).toBeNull();
    expect(bookingRunoutQuestion({ runout: null }, 'de')).toBeNull();
    expect(bookingRunoutFact(usage(), DE, 'de')).toBeNull();
    expect(bookingRunoutFact(usage({ empty: true, corrected_g: 44.5, left_g: null }), DE, 'de')).toBe(
      'War leer: Rest 44,5 g auf 0 g korrigiert',
    );
    expect(bookingRunoutFact(usage({ empty: true, left_g: null }), DE, 'de')).toBe('War leer');
    expect(bookingRunoutFact(usage({ empty: false, left_g: null }), DE, 'de')).toBeNull();
    // Its weight was set by a person after it ran out: nothing is corrected, answered or not.
    const kept = { weight_changed: true, left_g: null };
    expect(bookingRunoutFact(usage({ empty: true, ...kept }), DE, 'de')).toBe(
      'War leer. Das Gewicht wurde danach geändert und bleibt, wie es ist.',
    );
    expect(bookingRunoutFact(usage({ empty: null, ...kept }), DE, 'de')).toBe(
      'Das Gewicht wurde danach geändert und bleibt, wie es ist.',
    );
    expect(bookingRunoutFact(usage({ empty: false, ...kept }), DE, 'de')).toBeNull();
  });
});
