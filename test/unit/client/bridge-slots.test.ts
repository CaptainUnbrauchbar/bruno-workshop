import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BridgeError,
  bridgeApi,
  isBridgeSlot,
  isBridgeSlotAssignResult,
  isBridgeSlotReleaseResult,
  isBridgeSlotList,
  isBridgeSpoolList,
  SLOT_ASSIGN_TIMEOUT_MS,
} from '../../../src/client/api/bridge';
import { startPrinterLive, type LiveSocket } from '../../../src/client/lib/printerLive';
import {
  assignProgress,
  holderShowsFilament,
  slotReleaseAction,
  isAlreadyLinked,
  kProfileOutcome,
  linkChoices,
  replaceSlot,
  reportedFacts,
  showsSpool,
  slotAssignBlock,
  slotLabel,
  slotMode,
  slotSpoolView,
  slotsAvailable,
  slotsPollInterval,
  SLOTS_POLL_MS,
  snapshotTray,
  sourceText,
  spoolChoices,
  spoolMatches,
  spoolWeights,
  swatchColor,
  traySignature,
  withInventoryWeight,
  withInventoryWeights,
} from '../../../src/client/lib/slots';
import {
  BridgeSlotAssignResultSchema,
  BridgeSlotReleaseResultSchema,
  BridgeSlotListSchema,
  BridgeSlotSchema,
  BridgeSpoolListSchema,
  type AmsTray,
  type BridgeSlot,
  type BridgeSpool,
  type PrinterSnapshot,
} from '../../../src/shared/bridge';
import { DE, EN } from './messages';

const SETTINGS = { url: 'https://bridge.example.net', token: 'test-token-'.padEnd(43, 'x') };
const UUID = 'A1B2C3D4E5F60718293A4B5C6D7E8F90';

const spool = (overrides: Partial<BridgeSpool> = {}): BridgeSpool => ({
  id: 7,
  name: 'PLA Basic White',
  material: 'PLA',
  color_name: 'White',
  color_hex: '#FFFFFF',
  maker: 'Bambu Lab',
  quantity_g: 930.4,
  nominal_weight_g: 1000,
  bambu_tray_uuid: null,
  filament_id: 'GFA00',
  ...overrides,
});

const slot = (overrides: Partial<BridgeSlot> = {}): BridgeSlot => ({
  ams_id: 0,
  tray_id: 1,
  external: false,
  present: true,
  state: 11,
  in_use: false,
  reported: {
    tray_type: 'PLA',
    tray_info_idx: 'GFL99',
    color_hex: '#FFAA00FF',
    nozzle_temp_min: 190,
    nozzle_temp_max: 230,
    cali_idx: -1,
    bambu: false,
    tray_uuid: null,
  },
  assignment: null,
  spool: null,
  unverified: false,
  unknown_bambu_spool: false,
  ...overrides,
});

const EXTERNAL = slot({ ams_id: 255, tray_id: 254, external: true, present: null, state: null });
const BAMBU = slot({
  tray_id: 2,
  reported: { ...slot().reported!, bambu: true, tray_uuid: UUID, tray_info_idx: 'GFA00' },
});
const ASSIGNED = slot({
  tray_id: 0,
  assignment: { spool_id: 7, source: 'manual', assigned_at: '2026-12-18T10:00:00Z', cali_idx: 0 },
  spool: spool(),
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('slot contracts: guard and zod schema agree', () => {
  const slotSamples: [string, unknown][] = [
    ['a slot', slot()],
    ['the external holder', EXTERNAL],
    ['an assigned slot', ASSIGNED],
    ['without unverified (older bridge)', (({ unverified: _, ...rest }) => rest)(slot())],
    [
      'an unknown source (newer bridge)',
      { ...ASSIGNED, assignment: { ...ASSIGNED.assignment!, source: 'scan' } },
    ],
    ['reported null', slot({ reported: null })],
    ['a lower-case colour', slot({ reported: { ...slot().reported!, color_hex: '#ffaa00ff' } })],
    ['an extra field', { ...slot(), future: 1 }],
    ['unverified not a boolean', { ...slot(), unverified: 'yes' }],
    ['spool_id 0', { ...ASSIGNED, assignment: { ...ASSIGNED.assignment!, spool_id: 0 } }],
    ['an empty source', { ...ASSIGNED, assignment: { ...ASSIGNED.assignment!, source: '' } }],
    ['a spool without quantity', { ...ASSIGNED, spool: { ...spool(), quantity_g: null } }],
    ['missing unknown_bambu_spool', (({ unknown_bambu_spool: _, ...rest }) => rest)(slot())],
    ['null', null],
  ];

  it.each(slotSamples)('%s', (_name, sample) => {
    expect(isBridgeSlot(sample)).toBe(BridgeSlotSchema.safeParse(sample).success);
  });

  it('the list, the assign result and the spool list', () => {
    const lists: unknown[] = [
      { slots: [slot(), EXTERNAL, ASSIGNED] },
      { slots: [] },
      { slots: [{ ...slot(), in_use: null }] },
      {},
    ];
    for (const list of lists)
      expect(isBridgeSlotList(list)).toBe(BridgeSlotListSchema.safeParse(list).success);

    const results: unknown[] = [
      {
        slot: ASSIGNED,
        k_profile: { status: 'set', cali_idx: 0, name: 'Bambu PETG Basic', reason: 'matched' },
      },
      { slot: ASSIGNED, k_profile: null },
      { slot: ASSIGNED, k_profile: { status: 'tuned', cali_idx: 3, name: null, reason: 'guessed' } },
      { slot: ASSIGNED, k_profile: { status: 'failed', cali_idx: null, name: null, reason: null } },
      { slot: ASSIGNED, k_profile: { status: '', cali_idx: null, name: null, reason: null } },
      { slot: ASSIGNED },
    ];
    for (const result of results) {
      expect(isBridgeSlotAssignResult(result)).toBe(BridgeSlotAssignResultSchema.safeParse(result).success);
    }

    const released: unknown[] = [
      { ...EXTERNAL, printer_reset: { status: 'cleared', at: '2026-12-20T12:00:01Z' } },
      { ...EXTERNAL, printer_reset: { status: 'not_confirmed', at: null } },
      { ...EXTERNAL, printer_reset: { status: 'reset_later', at: null } },
      { ...slot(), printer_reset: null },
      slot(),
      { ...EXTERNAL, printer_reset: { status: '', at: null } },
      { ...EXTERNAL, printer_reset: { status: 'cleared' } },
      { ...EXTERNAL, printer_reset: 'cleared' },
      { printer_reset: null },
    ];
    for (const result of released) {
      expect(isBridgeSlotReleaseResult(result)).toBe(BridgeSlotReleaseResultSchema.safeParse(result).success);
    }

    const spoolLists: unknown[] = [
      { spools: [spool(), spool({ id: 8, filament_id: undefined })], synced_at: '2026-12-18T09:00:00Z' },
      { spools: [], synced_at: null },
      { spools: [spool({ id: 0 })], synced_at: null },
      { spools: [spool()] },
    ];
    for (const list of spoolLists) {
      expect(isBridgeSpoolList(list)).toBe(BridgeSpoolListSchema.safeParse(list).success);
    }
  });
});

describe('slot calls', () => {
  it('lists, assigns with a long time limit, releases, searches and links', async () => {
    const calls: { method?: string; url: string; body: string | null }[] = [];
    const fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ method: init?.method, url, body: (init?.body as string | undefined) ?? null });
      if (url.endsWith('/api/slots')) return json(200, { slots: [slot()] });
      if (init?.method === 'PUT') return json(200, { slot: ASSIGNED, k_profile: null });
      if (init?.method === 'DELETE')
        return json(200, { ...EXTERNAL, printer_reset: { status: 'cleared', at: null } });
      if (url.includes('/api/spools?')) return json(200, { spools: [spool()], synced_at: null });
      return json(200, spool({ bambu_tray_uuid: UUID }));
    }) as typeof globalThis.fetch;

    const timeouts: number[] = [];
    const realSetTimeout = globalThis.setTimeout;
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((handler: () => void, ms?: number) => {
      timeouts.push(ms ?? 0);
      return realSetTimeout(handler, 0x7fffffff);
    }) as typeof setTimeout);
    try {
      await bridgeApi.slots(SETTINGS, { fetch });
      await bridgeApi.assignSlot(SETTINGS, { ams_id: 0, tray_id: 1 }, 7, { fetch });
      await bridgeApi.releaseSlot(SETTINGS, { ams_id: 255, tray_id: 254 }, { fetch });
      await bridgeApi.spools(SETTINGS, '', { fetch });
      await bridgeApi.spools(SETTINGS, ' pla white ', { fetch });
      await bridgeApi.linkBambuSpool(SETTINGS, 7, UUID, false, { fetch });
      await bridgeApi.linkBambuSpool(SETTINGS, 7, UUID, true, { fetch });
    } finally {
      spy.mockRestore();
    }
    const base = SETTINGS.url;
    expect(calls).toEqual([
      { method: 'GET', url: `${base}/api/slots`, body: null },
      { method: 'PUT', url: `${base}/api/slots/0/1`, body: JSON.stringify({ spool_id: 7 }) },
      { method: 'DELETE', url: `${base}/api/slots/255/254`, body: null },
      { method: 'GET', url: `${base}/api/spools?limit=200`, body: null },
      { method: 'GET', url: `${base}/api/spools?limit=200&q=pla+white`, body: null },
      { method: 'POST', url: `${base}/api/spools/7/link`, body: JSON.stringify({ bambu_tray_uuid: UUID }) },
      {
        method: 'POST',
        url: `${base}/api/spools/7/link`,
        body: JSON.stringify({ bambu_tray_uuid: UUID, replace: true }),
      },
    ]);
    expect(timeouts[1]).toBe(SLOT_ASSIGN_TIMEOUT_MS);
    // The external holder's release waits for the printer to show it empty.
    expect(timeouts[2]).toBe(SLOT_ASSIGN_TIMEOUT_MS);
  });

  it('keeps the bridge’s refusal as it words it, and tells an already linked spool apart', async () => {
    const refused = (async () =>
      json(409, {
        error: {
          code: 'conflict',
          message: 'Die Spule hat schon eine andere Bambu-Spulen-ID.',
          details: [{ path: 'spools.already_linked', message: 'x' }],
        },
        spool: null,
      })) as typeof globalThis.fetch;
    const error = await bridgeApi.linkBambuSpool(SETTINGS, 7, UUID, false, { fetch: refused }).then(
      () => null,
      (err: unknown) => err,
    );
    expect(error).toBeInstanceOf(BridgeError);
    expect((error as BridgeError).message).toBe('Die Spule hat schon eine andere Bambu-Spulen-ID.');
    expect(isAlreadyLinked(error)).toBe(true);
    expect(isAlreadyLinked(new BridgeError('http', 'x', 409, 'conflict'))).toBe(false);
  });
});

describe('what a slot may do', () => {
  it('offers to clear the external holder whenever it reports a material, with or without a spool', () => {
    expect(holderShowsFilament(EXTERNAL)).toBe(true);
    expect(holderShowsFilament({ ...EXTERNAL, assignment: ASSIGNED.assignment })).toBe(true);
    const reported = (tray_type: string | null, tray_info_idx: string | null) => ({
      ...EXTERNAL,
      reported: { ...EXTERNAL.reported!, tray_type, tray_info_idx },
    });
    expect(holderShowsFilament(reported(null, null))).toBe(false);
    expect(holderShowsFilament(reported(' ', ''))).toBe(false);
    // A filament ID alone counts, as the bridge's own rule for an empty holder.
    expect(holderShowsFilament(reported(null, 'GFL99'))).toBe(true);
    expect(holderShowsFilament(reported('PLA', null))).toBe(true);
    expect(holderShowsFilament({ ...EXTERNAL, reported: null })).toBe(false);
    // An AMS slot reports its spool by itself: never "Clear holder".
    expect(holderShowsFilament(slot())).toBe(false);
  });

  it('labels the release as on an AMS slot with an assignment, "Clear holder" only without one', () => {
    expect(slotReleaseAction(EXTERNAL)).toBe('clearHolder');
    // With an assignment the external holder reads "Remove"; its confirmation says the holder is reset too.
    expect(slotReleaseAction({ ...EXTERNAL, assignment: ASSIGNED.assignment })).toBe('remove');
    expect(slotReleaseAction(ASSIGNED)).toBe('remove');
    expect(slotReleaseAction({ ...EXTERNAL, reported: null })).toBeNull();
    expect(slotReleaseAction(slot())).toBeNull();
  });

  it('blocks like the bridge: not reported, feeding, empty, reading', () => {
    expect(slotAssignBlock(slot())).toBeNull();
    expect(slotAssignBlock(slot({ reported: null }))).toBe('not_reported');
    expect(slotAssignBlock(slot({ in_use: true }))).toBe('feeding');
    expect(slotAssignBlock(slot({ present: false, state: 10 }))).toBe('empty');
    expect(slotAssignBlock(slot({ state: 5 }))).toBe('reading');
    expect(slotAssignBlock(slot({ reported: { ...slot().reported!, bambu: null } }))).toBe('reading');
    // The external holder has no sensor: neither empty nor reading, but feeding counts.
    expect(slotAssignBlock(EXTERNAL)).toBeNull();
    expect(slotAssignBlock({ ...EXTERNAL, in_use: true })).toBe('feeding');
    // An original Bambu spool is only recognised: fine while feeding, not without its spool ID.
    expect(slotAssignBlock({ ...BAMBU, in_use: true })).toBeNull();
    expect(slotAssignBlock({ ...BAMBU, reported: { ...BAMBU.reported!, tray_uuid: null } })).toBe('reading');
    expect(slotMode(BAMBU)).toBe('bambu');
    expect(slotMode(slot())).toBe('write');
  });

  it('shows the spool, or the hint that matters most', () => {
    expect(slotSpoolView(ASSIGNED)).toEqual({ spool: spool(), missingSpoolId: null, hint: null });
    expect(slotSpoolView({ ...ASSIGNED, spool: null }).missingSpoolId).toBe(7);
    expect(slotSpoolView(slot()).hint).toBe('none');
    expect(slotSpoolView(slot({ present: false })).hint).toBeNull();
    expect(slotSpoolView(slot({ present: false, unverified: true })).hint).toBeNull();
    expect(slotSpoolView({ ...BAMBU, unknown_bambu_spool: true }).hint).toBe('unknown_bambu');
    expect(slotSpoolView({ ...ASSIGNED, unverified: true }).hint).toBe('unverified');
    expect(slotSpoolView({ ...BAMBU, unknown_bambu_spool: true, unverified: true }).hint).toBe('unverified');
  });

  it('names the positions as the printer view does', () => {
    expect(slotLabel({ ams_id: 0, tray_id: 0 }, EN)).toBe('A1');
    expect(slotLabel({ ams_id: 1, tray_id: 3 }, EN)).toBe('B4');
    expect(slotLabel({ ams_id: 128, tray_id: 0 }, EN)).toBe('HT1');
    expect(slotLabel(EXTERNAL, EN)).toBe('External');
    expect(slotLabel(EXTERNAL, DE)).toBe('Extern');
  });

  it('writes the reported facts as codes', () => {
    expect(reportedFacts(slot(), EN, 'en')).toBe('PLA · #FFAA00 · GFL99 · K default');
    expect(reportedFacts(BAMBU, DE, 'de')).toBe('PLA · #FFAA00 · GFA00 · K Standard · Bambu-Spule');
    expect(reportedFacts(slot({ reported: { ...slot().reported!, cali_idx: 2 } }), EN, 'en')).toContain(
      'K 2',
    );
    expect(reportedFacts(slot({ present: false }), EN, 'en')).toBe('empty');
    expect(reportedFacts(slot({ reported: null }), EN, 'en')).toBeNull();
    expect(sourceText('bambu', EN)).toBe('recognised by its Bambu spool ID');
    expect(sourceText('scan', DE)).toBe('Quelle scan');
  });

  it('draws only colours it can read', () => {
    expect(swatchColor('#ffaa00ff')).toBe('#FFAA00FF');
    expect(swatchColor('#FFAA00')).toBe('#FFAA00');
    expect(swatchColor('red')).toBeNull();
    expect(swatchColor('#FFF;background:url(x)')).toBeNull();
    expect(swatchColor(null)).toBeNull();
  });
});

describe('the spool picker', () => {
  const spools = [
    spool({ id: 1, name: 'PETG Black', material: 'PETG', color_name: 'Black', color_hex: '#000000' }),
    spool({ id: 2, name: 'PLA Matte Red', material: 'PLA', color_name: 'Red', maker: 'Sunlu' }),
    spool({ id: 3, name: 'Bambu PLA Basic', material: 'PLA', bambu_tray_uuid: UUID }),
    spool({ id: 7, name: 'pla basic white', material: 'pla' }),
  ];

  it('searches every word in name, material, colour, code and maker', () => {
    expect(spoolMatches(spools[1]!, 'red sunlu')).toBe(true);
    expect(spoolMatches(spools[1]!, 'red bambu')).toBe(false);
    expect(spoolMatches(spools[0]!, '#000')).toBe(true);
    expect(spoolMatches(spools[0]!, '  ')).toBe(true);
  });

  it('puts the slot’s material first, then by name, and marks the current and placed spools', () => {
    const elsewhere = {
      ...ASSIGNED,
      ams_id: 1,
      tray_id: 0,
      assignment: { ...ASSIGNED.assignment!, spool_id: 2 },
    };
    const here = slot({
      assignment: { spool_id: 7, source: 'manual', assigned_at: '2026-12-18T10:00:00Z', cali_idx: null },
    });
    const choices = spoolChoices(spools, here, [here, elsewhere], '', 'en');
    // The Bambu spool (3) is not offered for another AMS slot: the bridge refuses it there by hand.
    expect(choices.map((c) => c.spool.id)).toEqual([7, 2, 1]);
    expect(choices.map((c) => c.sameMaterial)).toEqual([true, true, false]);
    expect(choices.find((c) => c.spool.id === 7)?.current).toBe(true);
    expect(choices.find((c) => c.spool.id === 2)?.inSlot?.ams_id).toBe(1);
    expect(spoolChoices(spools, here, [here], 'red', 'en').map((c) => c.spool.id)).toEqual([2]);
  });

  it('offers an original Bambu spool only its own spool', () => {
    expect(spoolChoices(spools, BAMBU, [BAMBU], '', 'en').map((c) => c.spool.id)).toEqual([3]);
    const other = { ...BAMBU, reported: { ...BAMBU.reported!, tray_uuid: 'F'.repeat(32) } };
    expect(spoolChoices(spools, other, [other], '', 'en')).toEqual([]);
  });

  it('offers a spool with a Bambu spool ID by hand only for the external holder', () => {
    const external = slot({ ams_id: 255, tray_id: 254, external: true });
    expect(spoolChoices(spools, external, [external], '', 'en').map((c) => c.spool.id)).toContain(3);
  });

  it('links spools without a Bambu spool ID first', () => {
    const unknown = { ...BAMBU, unknown_bambu_spool: true };
    expect(linkChoices(spools, unknown, [unknown], '', 'en').map((c) => c.spool.id)).toEqual([7, 2, 1, 3]);
  });
});

describe("the grams from the app's own inventory", () => {
  const weights = spoolWeights([
    { id: 7, item_type: 'filament', quantity: 427 },
    { id: 8, item_type: 'part', quantity: 3 },
  ]);

  it('takes the quantity of every filament spool of the inventory, and nothing of other items', () => {
    expect([...weights]).toEqual([[7, 427]]);
    expect(spoolWeights(undefined).size).toBe(0);
  });

  it("puts the inventory's grams into the slots and keeps everything else of the bridge", () => {
    const held = slot({
      assignment: { spool_id: 7, source: 'manual', assigned_at: '2026-12-19T01:30:48Z', cali_idx: null },
      spool: spool(),
    });
    const unknown = slot({ tray_id: 2, spool: spool({ id: 9 }) });
    const empty = slot({ tray_id: 3 });
    const [first, second, third] = withInventoryWeights([held, unknown, empty], weights)!;
    expect(first).toEqual({ ...held, spool: { ...spool(), quantity_g: 427 } });
    // A spool the inventory does not hold (yet) keeps the bridge's grams; an empty slot stays as it is.
    expect(second).toBe(unknown);
    expect(third).toBe(empty);
    expect(withInventoryWeights(undefined, weights)).toBeUndefined();
    const list = [held];
    expect(withInventoryWeights(list, new Map())).toBe(list);
  });

  it('gives the spool picker the same grams', () => {
    expect(withInventoryWeight(spool(), weights).quantity_g).toBe(427);
    const same = spool({ quantity_g: 427 });
    expect(withInventoryWeight(same, weights)).toBe(same);
  });
});

describe('progress and outcome of an assignment', () => {
  const tray = (overrides: Partial<AmsTray> = {}): AmsTray => ({
    slot: 1,
    present: true,
    material: 'PLA',
    name: null,
    color_hex: '#FFFFFFFF',
    remain_percent: null,
    bambu_spool: false,
    in_use: false,
    ...overrides,
  });

  it('sees the printer’s confirmation in the snapshot', () => {
    expect(showsSpool(tray(), spool())).toBe(true);
    expect(showsSpool(tray({ color_hex: '#FFAA00FF' }), spool())).toBe(false);
    expect(showsSpool(tray({ material: 'PETG' }), spool())).toBe(false);
    expect(showsSpool(tray({ present: false }), spool())).toBe(false);
    expect(showsSpool(tray({ color_hex: null }), spool({ color_hex: null }))).toBe(true);
    expect(showsSpool(null, spool())).toBe(false);
  });

  it('finds the position in the snapshot', () => {
    const snapshot = {
      ams: [{ id: 0, humidity_percent: null, temperature: null, firmware: null, trays: [tray()] }],
      external_spool: null,
    } as unknown as PrinterSnapshot;
    expect(snapshotTray(snapshot, { ams_id: 0, tray_id: 1 })).toEqual(tray());
    expect(snapshotTray(snapshot, { ams_id: 0, tray_id: 3 })).toBeNull();
    expect(snapshotTray(snapshot, EXTERNAL)).toBeNull();
    expect(snapshotTray(undefined, EXTERNAL)).toBeNull();
    expect(traySignature(snapshot)).toBe('0/1:true:false:PLA:#FFFFFFFF:false|ext:-');
    expect(traySignature(undefined)).toBe('');
  });

  it('walks the two steps', () => {
    expect(assignProgress({ confirmed: false, finished: false, failed: false })).toEqual({
      write: 'running',
      kProfile: 'waiting',
    });
    expect(assignProgress({ confirmed: true, finished: false, failed: false })).toEqual({
      write: 'done',
      kProfile: 'running',
    });
    expect(assignProgress({ confirmed: false, finished: true, failed: false })).toEqual({
      write: 'done',
      kProfile: 'done',
    });
    expect(assignProgress({ confirmed: false, finished: false, failed: true })).toEqual({
      write: 'failed',
      kProfile: 'waiting',
    });
    expect(assignProgress({ confirmed: true, finished: false, failed: true }).kProfile).toBe('failed');
  });

  it('says which K profile the slot uses', () => {
    const k = (
      status: string,
      extra: Partial<{ cali_idx: number | null; name: string | null; reason: string | null }> = {},
    ) => ({
      status,
      cali_idx: 0,
      name: 'Bambu PETG Basic',
      reason: 'matched',
      ...extra,
    });
    expect(kProfileOutcome(k('set'), 'GFG00', EN, 'en')).toEqual({
      tone: 'ok',
      text: 'K profile: Bambu PETG Basic',
      detail: null,
    });
    expect(kProfileOutcome(k('unchanged'), 'GFG00', DE, 'de').text).toBe(
      'K-Profil: Bambu PETG Basic (schon gewählt)',
    );
    expect(kProfileOutcome(k('set', { name: null, cali_idx: 3 }), null, EN, 'en').text).toBe(
      'K profile: profile 3',
    );
    const none = kProfileOutcome(
      k('default', { cali_idx: -1, name: null, reason: 'none' }),
      'GFG00',
      EN,
      'en',
    );
    expect(none.tone).toBe('muted');
    expect(none.text).toBe('K profile: printer default');
    expect(none.detail).toBe('No K profile for GFG00 and this nozzle on the printer.');
    expect(
      kProfileOutcome(k('default', { cali_idx: -1, name: null, reason: 'ambiguous' }), null, DE, 'de').detail,
    ).toBe('Mehrere K-Profile für die Filament-ID und diese Düse: Der Druckerstandard gilt.');
    const failed = kProfileOutcome(k('failed', { cali_idx: null, name: null, reason: null }), null, EN, 'en');
    expect(failed.tone).toBe('warn');
    expect(failed.detail).toContain('Select the K profile on the printer');
    expect(kProfileOutcome(null, null, EN, 'en').text).toContain('Bambu spool');
    expect(kProfileOutcome(k('tuned'), null, EN, 'en')).toEqual({
      tone: 'muted',
      text: 'K profile: tuned',
      detail: null,
    });
  });
});

describe('keeping the slots fresh', () => {
  it('polls slower while live, stops when hidden, without the API and after a refused token', () => {
    expect(slotsPollInterval({ visible: true, live: false, error: null })).toBe(SLOTS_POLL_MS.polling);
    expect(slotsPollInterval({ visible: true, live: true, error: null })).toBe(SLOTS_POLL_MS.live);
    expect(slotsPollInterval({ visible: false, live: false, error: null })).toBe(false);
    const missing = new BridgeError('http', 'Not found', 404, 'not_found');
    expect(slotsPollInterval({ visible: true, live: false, error: missing })).toBe(false);
    expect(slotsAvailable(missing)).toBe(false);
    expect(slotsAvailable(new BridgeError('network', 'network'))).toBe(true);
    expect(
      slotsPollInterval({ visible: true, live: false, error: new BridgeError('unauthorized', 'x', 401) }),
    ).toBe(false);
    expect(
      slotsPollInterval({ visible: true, live: true, error: new BridgeError('network', 'network') }),
    ).toBe(SLOTS_POLL_MS.error);
  });

  it('replaces a slot in the list, or appends it', () => {
    const list = [slot(), EXTERNAL];
    expect(replaceSlot(list, { ...slot(), in_use: true })[0]!.in_use).toBe(true);
    expect(replaceSlot(list, ASSIGNED)).toHaveLength(3);
  });
});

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

describe('the live slots message', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('hands on a list that passes the guard and ignores one that does not, without giving up', async () => {
    const received: BridgeSlot[][] = [];
    const states: string[] = [];
    const live = startPrinterLive({
      url: SETTINGS.url,
      fetchTicket: async () => 'ticket',
      onSnapshot: () => {},
      onSlots: (list) => received.push(list.slots),
      onState: (state) => states.push(state),
      WebSocket: FakeSocket,
    });
    await vi.advanceTimersByTimeAsync(0);
    FakeSocket.last!.send({ type: 'slots', event: null, slots: [slot(), EXTERNAL] });
    FakeSocket.last!.send({ type: 'slots', event: null, slots: [{ broken: true }] });
    FakeSocket.last!.send({ type: 'slots', event: { kind: 'released' }, slots: [ASSIGNED] });
    expect(received).toEqual([[slot(), EXTERNAL], [ASSIGNED]]);
    expect(states).not.toContain('stopped');
    live.stop();
  });
});
