// The spools chosen for a job (bruno-bridge PR 197): the bridge looks each up in the slots at every pre-flight. The
// contract against the schemas, and what the queue card says: the chosen spool by name, its slot also while another one
// is missing, and the loaded spools a person may take for that one.
import { describe, expect, it } from 'vitest';
import { bridgeApi, isBridgeJob } from '../../../src/client/api/bridge';
import { chosenSpoolLabel, jobFilamentSlot, spoolTakes } from '../../../src/client/lib/bridgeQueue';
import { BridgeJobSchema, type BridgeJob, type BridgePreflightResult } from '../../../src/shared/bridge';
import { JOB, MISSING, MOVED } from './chosenSpools';
import { DE, EN } from './messages';

const SETTINGS = { url: 'https://bridge.example.net', token: 'x'.repeat(43) };
const [BLACK, WHITE] = JOB.filaments as [BridgeJob['filaments'][0], BridgeJob['filaments'][0]];
const result = (job: BridgeJob) => job.preflight_result as BridgePreflightResult;
const withResult = (job: BridgeJob, changes: object): BridgeJob =>
  ({ ...job, preflight_result: { ...result(job), ...changes } }) as BridgeJob;

describe('the contract: guard and schema agree', () => {
  const entry = result(MISSING).filaments![1]!;
  const blocker = result(MISSING).blockers[0]!;
  const spool = blocker.substitutes![0]!;
  it.each<[string, unknown, boolean]>([
    ['a spool that moved', MOVED, true],
    ['a missing spool', MISSING, true],
    ['an older bridge without the fields', JOB, true],
    [
      'a spool without a code',
      { ...MOVED, filament_spools: [{ ...MOVED.filament_spools![0], code: null }] },
      true,
    ],
    [
      'a spool without a name',
      { ...MOVED, filament_spools: [{ filament_id: 1, spool_id: 4, code: null }] },
      false,
    ],
    [
      'a status a newer bridge adds',
      withResult(MISSING, { filaments: [{ ...entry, status: 'later' }] }),
      true,
    ],
    [
      'a target that is none',
      withResult(MISSING, { filaments: [{ ...entry, target: { kind: 'ams', unit: -1, slot: 0 } }] }),
      false,
    ],
    [
      'a substitute on the holder',
      withResult(MISSING, {
        blockers: [{ ...blocker, substitutes: [{ ...spool, target: { kind: 'external' } }] }],
      }),
      true,
    ],
    [
      'a substitute in no slot',
      withResult(MISSING, { blockers: [{ ...blocker, substitutes: [{ ...spool, target: null }] }] }),
      false,
    ],
    ['a note without its text', withResult(MOVED, { notes: [{ code: 'spool_moved', scope: 'job' }] }), false],
  ])('%s', (_name, sample, valid) => {
    expect(BridgeJobSchema.safeParse(sample).success).toBe(valid);
    expect(isBridgeJob(sample)).toBe(valid);
  });
});

describe('where a filament is printed from', () => {
  it('follows the mapping, and stays known while another spool is missing', () => {
    expect(jobFilamentSlot(BLACK, result(MOVED), EN)).toEqual({ kind: 'slot', label: 'A2' });
    expect(jobFilamentSlot(WHITE, result(MISSING), EN)).toEqual({ kind: 'slot', label: 'A1' });
    expect(jobFilamentSlot(BLACK, result(MISSING), EN)).toEqual({ kind: 'open', label: 'unmapped' });
    expect(jobFilamentSlot(BLACK, result(MISSING), DE)).toEqual({ kind: 'open', label: 'offen' });
  });

  it('stays known with every blocker of a chosen spool', () => {
    for (const code of ['spool_in_two_slots', 'spool_slot_unverified', 'spool_slot_taken']) {
      const seen = result(withResult(MISSING, { blockers: [{ code, scope: 'job', message: 'x' }] }));
      expect(jobFilamentSlot(WHITE, seen, EN)).toEqual({ kind: 'slot', label: 'A1' });
    }
  });

  it('says nothing while the job is blocked by more than a spool, as an older bridge has it', () => {
    const nozzle = { code: 'nozzle_mismatch', scope: 'job', message: 'Another nozzle.' };
    const more = result(withResult(MISSING, { blockers: [...result(MISSING).blockers, nozzle] }));
    for (const seen of [more, result(withResult(MISSING, { blockers: [nozzle] })), null, undefined])
      expect(jobFilamentSlot(WHITE, seen, EN)).toEqual({ kind: 'unmapped' });
  });
});

describe('the chosen spool of a filament', () => {
  it('is named with the code on its label, also while it is missing or not checked yet', () => {
    expect(chosenSpoolLabel(MOVED, BLACK)).toBe('PLA Schwarz (F004)');
    expect(chosenSpoolLabel(MISSING, BLACK)).toBe('PLA Schwarz (F004)');
    expect(chosenSpoolLabel({ ...MOVED, preflight_result: null }, BLACK)).toBe('PLA Schwarz (F004)');
    const plain = { ...MOVED, filament_spools: [{ ...MOVED.filament_spools![0]!, code: null }] };
    expect(chosenSpoolLabel(plain, BLACK)).toBe('PLA Schwarz');
    expect(chosenSpoolLabel(plain, WHITE)).toBeNull();
    expect(chosenSpoolLabel(JOB, BLACK)).toBeNull();
  });

  it('is not claimed for a slot set by hand, which comes first', () => {
    const byHand = withResult(MOVED, {
      filaments: [{ ...result(MOVED).filaments![0], match_kind: 'manual' }],
    });
    expect(chosenSpoolLabel(byHand, BLACK)).toBeNull();
  });
});

describe('another spool for a missing one', () => {
  const blocker = result(MISSING).blockers[0]!;
  it('is offered with its slot, only while the job is on hold', () => {
    expect(spoolTakes(MISSING, blocker, EN)).toEqual([
      { filamentId: 1, spoolId: 6, label: 'Take PLA Schwarz (F006) from A3' },
    ]);
    expect(spoolTakes(MISSING, blocker, DE)[0]!.label).toBe('PLA Schwarz (F006) aus A3 nehmen');
    expect(spoolTakes({ ...MISSING, on_hold: false }, blocker, EN)).toEqual([]);
    expect(spoolTakes({ ...MISSING, status: 'CANCELLED' }, blocker, EN)).toEqual([]);
  });

  it('names the external holder, and offers nothing without substitutes', () => {
    const holder = {
      ...blocker,
      substitutes: [{ ...blocker.substitutes![0]!, target: { kind: 'external' as const } }],
    };
    expect(spoolTakes(MISSING, holder, EN)[0]!.label).toBe(
      'Take PLA Schwarz (F006) from the external holder',
    );
    expect(spoolTakes(MISSING, holder, DE)[0]!.label).toBe('PLA Schwarz (F006) vom externen Halter nehmen');
    expect(spoolTakes(MISSING, { ...blocker, substitutes: [] }, EN)).toEqual([]);
    expect(spoolTakes(MISSING, { code: 'spool_not_loaded', scope: 'job', message: 'x' }, EN)).toEqual([]);
  });

  it('is taken with PATCH /api/jobs/{id}', async () => {
    const calls: { url: string; method?: string; body: unknown }[] = [];
    const fetch = ((url: string, init: RequestInit) => {
      calls.push({ url, method: init.method, body: JSON.parse(String(init.body)) });
      return Promise.resolve(new Response(JSON.stringify(MOVED), { status: 200 }));
    }) as unknown as typeof globalThis.fetch;
    expect(await bridgeApi.takeJobSpool(SETTINGS, 7, { filamentId: 1, spoolId: 6 }, { fetch })).toEqual(
      MOVED,
    );
    expect(calls).toEqual([
      {
        url: 'https://bridge.example.net/api/jobs/7',
        method: 'PATCH',
        body: { filament_spools: [{ filament_id: 1, spool_id: 6 }] },
      },
    ]);
  });
});
