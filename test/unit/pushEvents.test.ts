import { describe, expect, it } from 'vitest';
import type { BridgeEventResult, BridgeNotice } from '../../src/shared/bridgeChannel';
import { API_MESSAGES } from '../../src/shared/i18n/api';
import {
  MACHINE_TWIN,
  NOTICE_PUSH_EVENT,
  PUSH_EVENTS,
  pushEnabled,
  pushEventsFor,
  pushPreferences,
  statusPushEvent,
  twinJobEvent,
  lateBy,
  LATE_EVENT_MS,
} from '../../src/shared/pushEvents';
import {
  freshNotices,
  noticeMessage,
  noticeTag,
  noticeWanted,
  printErrorCode,
  PRINTER_PATH,
  statusCauses,
} from '../../src/worker/services/machinePush';
import type { IdentifiedEvent } from '../../src/worker/services/bridge/events';

const { en, de } = API_MESSAGES;
const NOW = new Date('2026-12-18T14:10:00Z');
const job = { id: 41, request_id: 7, filename: 'bracket.gcode.3mf', plate: 1 };

const finished = (overrides: Partial<BridgeNotice> = {}): BridgeNotice =>
  ({
    id: 'a0000000-0000-4000-8000-000000000001',
    type: 'print_finished',
    occurred_at: '2026-12-18T14:03:00Z',
    expires_at: '2026-12-18T20:03:00Z',
    job,
    data: null,
    ...overrides,
  }) as BridgeNotice;

const paused = (data: Record<string, unknown>, more: Partial<BridgeNotice> = {}): BridgeNotice =>
  ({
    ...finished(),
    type: 'print_paused',
    expires_at: '2026-12-18T15:03:00Z',
    data,
    ...more,
  }) as BridgeNotice;

const hms = (message: { en: string; de: string } | null): BridgeNotice =>
  ({
    ...finished(),
    type: 'hms_error',
    job: null,
    expires_at: '2026-12-18T15:03:00Z',
    data: { code: '0700-2000-0002-0001', message },
  }) as BridgeNotice;

describe('the switches', () => {
  it('a friend has the four of their own, an admin all of them', () => {
    expect(pushEventsFor('user')).toEqual([
      'request_printing',
      'request_done',
      'request_other',
      'slicing_ended',
    ]);
    expect(pushEventsFor('admin')).toEqual([...PUSH_EVENTS]);
  });

  it('default on: the status pushes as before, and the printer events for admins', () => {
    for (const event of PUSH_EVENTS) expect(pushEnabled(event, 'admin', undefined)).toBe(true);
    expect(pushEnabled('request_done', 'user', null)).toBe(true);
  });

  it('a stored switch wins; an admin-only kind never reaches a friend, whatever is stored', () => {
    expect(pushEnabled('request_done', 'user', false)).toBe(false);
    expect(pushEnabled('print_paused', 'admin', false)).toBe(false);
    expect(pushEnabled('print_paused', 'user', true)).toBe(false);
    expect(pushEnabled('hms_error', 'user', undefined)).toBe(false);
  });

  it('the status pushes map to started, finished and the rest', () => {
    expect(statusPushEvent('printing')).toBe('request_printing');
    expect(statusPushEvent('done')).toBe('request_done');
    for (const status of ['queued', 'picked_up', 'rejected'] as const) {
      expect(statusPushEvent(status)).toBe('request_other');
    }
  });

  it('the list for the settings fills in the defaults and keeps the order', () => {
    const list = pushPreferences('admin', new Map([['print_paused', false]]));
    expect(list.map((entry) => entry.event)).toEqual([...PUSH_EVENTS]);
    expect(list.find((entry) => entry.event === 'print_paused')).toEqual({
      event: 'print_paused',
      enabled: false,
      default: true,
    });
    expect(pushPreferences('user', new Map([['hms_error', true]])).map((e) => e.event)).not.toContain(
      'hms_error',
    );
  });

  it('every notice type of the contract has its switch; the end of a print stands in for the status push', () => {
    expect(NOTICE_PUSH_EVENT).toEqual({
      print_finished: 'print_finished',
      print_failed: 'print_failed',
      print_paused: 'print_paused',
      hms_error: 'hms_error',
    });
    // A failure is no pair: its notice comes after the job event and must reach an admin who owns the request.
    expect(MACHINE_TWIN).toEqual({ job_completed: 'print_finished' });
    expect(twinJobEvent('print_finished')).toBe('job_completed');
    expect(twinJobEvent('print_failed')).toBeUndefined();
    expect(twinJobEvent('hms_error')).toBeUndefined();
  });
});

describe('which events of a call become pushes', () => {
  const event = (id: string, type: string, more: Partial<IdentifiedEvent> = {}): IdentifiedEvent => ({
    id,
    type,
    occurred_at: '2026-12-18T14:03:00Z',
    expires_at: '2026-12-18T20:03:00Z',
    job,
    data: type === 'print_paused' ? { cause: 'filament_runout' } : null,
    ...more,
  });
  const result = (
    id: string,
    outcome: BridgeEventResult['result'],
    more: Partial<BridgeEventResult> = {},
  ) => ({
    id,
    result: outcome,
    duplicate: false,
    ...more,
  });

  it('a notice the intake recorded for the first time, not a repeat, not an expired or unknown one', () => {
    const events = [
      event('A0000000-0000-4000-8000-00000000000A', 'print_finished'),
      event('b0000000-0000-4000-8000-00000000000b', 'print_paused'),
      event('c0000000-0000-4000-8000-00000000000c', 'hms_error', { data: { code: 'x' } }),
      event('d0000000-0000-4000-8000-00000000000d', 'print_started'),
    ];
    const results = [
      result('a0000000-0000-4000-8000-00000000000a', 'recorded'),
      result('b0000000-0000-4000-8000-00000000000b', 'recorded', { duplicate: true }),
      result('c0000000-0000-4000-8000-00000000000c', 'expired'),
      result('d0000000-0000-4000-8000-00000000000d', 'unsupported'),
    ];
    expect(freshNotices(events, results, NOW).map((n) => n.type)).toEqual(['print_finished']);
  });

  it('a notice whose time has passed by now gives none', () => {
    const events = [event('a0000000-0000-4000-8000-00000000000a', 'print_finished')];
    const results = [result('a0000000-0000-4000-8000-00000000000a', 'recorded')];
    expect(freshNotices(events, results, new Date('2026-12-18T20:03:00Z'))).toEqual([]);
  });

  it('the cause of a status push is the last event of the call that changed the request', () => {
    const events = [
      event('a0000000-0000-4000-8000-00000000000a', 'job_started', { expires_at: undefined }),
      event('b0000000-0000-4000-8000-00000000000b', 'job_completed', { expires_at: undefined }),
      event('c0000000-0000-4000-8000-00000000000c', 'job_outcome', { expires_at: undefined }),
    ];
    const request = (changed: boolean) => ({ id: 7, status: 'done' as const, changed });
    const results = [
      result('a0000000-0000-4000-8000-00000000000a', 'applied', { request: request(true) }),
      result('b0000000-0000-4000-8000-00000000000b', 'applied', { request: request(true) }),
      result('c0000000-0000-4000-8000-00000000000c', 'applied', { request: request(false) }),
    ];
    expect(statusCauses(events, results)).toEqual(
      new Map([[7, { type: 'job_completed', eventId: 'b0000000-0000-4000-8000-00000000000b' }]]),
    );
    // A repeat causes nothing.
    expect(statusCauses(events, [{ ...results[1]!, duplicate: true }])).toEqual(new Map());
  });
});

describe('the text of a notice', () => {
  const titled = { requestTitle: 'Bike phone mount' };

  it('print finished: the request and the file, in the recipient’s language, to the printer view', () => {
    expect(noticeMessage(finished(), titled, en, 'en')).toEqual({
      title: 'Print finished – clear the plate',
      body: '“Bike phone mount” · bracket.gcode.3mf',
      url: PRINTER_PATH,
      tag: 'job-7',
    });
    const second = finished({ job: { ...job, plate: 2 } });
    expect(noticeMessage(second, titled, de, 'de').body).toBe(
      '„Bike phone mount“ · bracket.gcode.3mf, Platte 2',
    );
  });

  it('a long request title is shortened as in the status push (60 characters)', () => {
    const long = { requestTitle: 'x'.repeat(120) };
    expect(noticeMessage(finished(), long, en, 'en').body).toBe(`“${'x'.repeat(59)}…” · bracket.gcode.3mf`);
  });

  it('print finished without a job: the bridge’s name, or the request to clear the plate', () => {
    const named = finished({ job: null, data: { name: 'Benchy' } } as Partial<BridgeNotice>);
    expect(noticeMessage(named, { requestTitle: null }, en, 'en')).toMatchObject({
      body: 'Benchy',
      tag: 'printer',
    });
    const bare = finished({ job: null, data: null } as Partial<BridgeNotice>);
    expect(noticeMessage(bare, { requestTitle: null }, en, 'en').body).toBe(
      'The plate has to be cleared before the next print.',
    );
  });

  it('paused: the cause in the title, the printer’s code for an error; a person’s pause gives none', () => {
    const runout = noticeMessage(paused({ cause: 'filament_runout' }), titled, en, 'en');
    expect(runout.title).toBe('Print paused: the filament ran out');
    expect(runout.body).toBe('“Bike phone mount” · bracket.gcode.3mf\nThe printer waits for you.');
    const error = noticeMessage(paused({ cause: 'error', print_error: 50348044 }), titled, de, 'de');
    expect(error.title).toBe('Druck pausiert wegen eines Fehlers');
    expect(error.body).toContain('Fehler 0300-400C. Der Drucker wartet auf dich.');
    expect(noticeWanted(paused({ cause: 'user' }))).toBe(false);
    expect(noticeWanted(paused({ cause: 'unknown' }))).toBe(true);
  });

  it('paused: the bridge’s own text in the recipient’s language, the code beside the wait', () => {
    const message = { en: 'The print was stopped.', de: 'Der Druck wurde angehalten.' };
    const error = paused({ cause: 'error', print_error: 50348044, message });
    expect(noticeMessage(error, titled, de, 'de').body).toBe(
      '„Bike phone mount“ · bracket.gcode.3mf\nDer Druck wurde angehalten.\n0300-400C · Der Drucker wartet auf dich.',
    );
    expect(noticeMessage(error, titled, en, 'en').body).toContain(
      'The print was stopped.\n0300-400C · The printer waits for you.',
    );
    // A text without a code (an HMS error explains the pause), and no text: as before.
    const runout = paused({ cause: 'filament_runout', print_error: null, message });
    expect(noticeMessage(runout, titled, en, 'en').body).toContain(
      'The print was stopped.\nThe printer waits for you.',
    );
    const bare = paused({ cause: 'error', print_error: 50348044, message: null });
    expect(noticeMessage(bare, titled, en, 'en').body).toContain(
      'Error 0300-400C. The printer waits for you.',
    );
  });

  it('out of filament with the slot known: slot and spool in the title, how far it is and what to do', () => {
    const runout = {
      slot: { ams_id: 0, tray_id: 1 },
      spool: { id: 8, name: 'PLA Schwarz' },
      percent: 62.4,
      layer: 142,
    };
    const data = {
      cause: 'filament_runout',
      print_error: 0x0700_8011,
      message: { en: 'x', de: 'x' },
      runout,
    };
    expect(noticeMessage(paused(data), titled, de, 'de')).toMatchObject({
      title: 'Filament leer: A2 · PLA Schwarz',
      body: 'Bike phone mount wartet bei 62 %. Neue Spule einschieben, dann fortsetzen.',
    });
    expect(noticeMessage(paused(data), titled, en, 'en')).toMatchObject({
      title: 'Out of filament: A2 · PLA Schwarz',
      body: 'Bike phone mount is waiting at 62 %. Push in a new spool, then resume.',
    });
    // No spool known, no request: the slot alone, the file.
    const bare = paused({ ...data, runout: { ...runout, spool: null, slot: { ams_id: 128, tray_id: 0 } } });
    expect(noticeMessage(bare, { requestTitle: null }, en, 'en')).toMatchObject({
      title: 'Out of filament: HT1',
      body: 'bracket.gcode.3mf is waiting at 62 %. Push in a new spool, then resume.',
    });
    const external = paused({ ...data, runout: { ...runout, slot: { ams_id: 255, tray_id: 254 } } });
    expect(noticeMessage(external, titled, de, 'de')).toMatchObject({
      title: 'Filament leer: Externe Spule · PLA Schwarz',
      body: 'Bike phone mount wartet bei 62 %. Neues Filament einlegen, dann fortsetzen.',
    });
  });

  it('HMS error: the bridge’s text in the recipient’s language, and the code', () => {
    const message = { en: 'AMS slot 1 filament has run out.', de: 'Das Filament in Slot 1 ist leer.' };
    expect(noticeMessage(hms(message), { requestTitle: null }, de, 'de')).toMatchObject({
      title: 'Druckerfehler',
      body: 'Das Filament in Slot 1 ist leer.\n0700-2000-0002-0001',
    });
    expect(noticeMessage(hms(null), { requestTitle: null }, en, 'en').body).toBe(
      'The printer view shows what it means.\n0700-2000-0002-0001',
    );
  });

  it('a tag per print: the request’s, else the job’s, else the printer’s', () => {
    expect(noticeTag(finished())).toBe('job-7');
    expect(noticeTag(finished({ job: { ...job, request_id: null } }))).toBe('print-41');
    expect(noticeTag(finished({ job: null }))).toBe('printer');
  });

  it('the printer’s error code as Bambu writes it', () => {
    expect(printErrorCode(50348044)).toBe('0300-400C');
    expect(printErrorCode(0)).toBe('0000-0000');
  });
});

describe('a job event that arrives late', () => {
  const arrival = new Date('2026-12-18T15:00:00Z');

  it('more than an hour after it happened: late by so many minutes; up to an hour: in time', () => {
    expect(LATE_EVENT_MS).toBe(3_600_000);
    expect(lateBy('2026-12-18T14:01:00Z', arrival)).toBeNull();
    expect(lateBy('2026-12-18T14:00:00Z', arrival)).toBeNull();
    expect(lateBy('2026-12-18T13:59:00Z', arrival)).toBe(61);
    expect(lateBy('2026-12-17T15:00:00Z', arrival)).toBe(24 * 60);
    // An event from the future (a bridge clock ahead) is never late.
    expect(lateBy('2026-12-18T16:00:00Z', arrival)).toBeNull();
  });

  it('by the app’s clock: the bridge’s clock behind or ahead is corrected', () => {
    const twoHours = 2 * 3_600_000;
    // The bridge's clock is two hours behind: its "12:30" is 14:30 by the app's clock – half an hour, in time.
    expect(lateBy('2026-12-18T12:30:00Z', arrival, twoHours)).toBeNull();
    // Two hours ahead: its "15:30" is 13:30 by the app's clock – 90 minutes late.
    expect(lateBy('2026-12-18T15:30:00Z', arrival, -twoHours)).toBe(90);
  });

  it('an unreadable time is never late', () => {
    expect(lateBy('yesterday', arrival)).toBeNull();
  });
});
