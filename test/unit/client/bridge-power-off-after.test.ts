import { describe, expect, it } from 'vitest';
import { BridgeError, bridgeApi, isBridgeJob, releaseRequestBody } from '../../../src/client/api/bridge';
import {
  otherJobReleased,
  powerOffAfterOffered,
  powerOffAfterShown,
  releasePowerOffAfter,
} from '../../../src/client/lib/powerOffAfter';
import { de } from '../../../src/client/i18n/de';
import { en } from '../../../src/client/i18n/en';
import {
  BridgeJobPowerOffAfterRequestSchema,
  BridgeJobSchema,
  BridgeReleaseRequestSchema,
  type BridgeJob,
} from '../../../src/shared/bridge';

const SETTINGS = { url: 'https://bridge.example.net', token: 'test-token-'.padEnd(43, 'x') };

const JOB: BridgeJob = {
  id: 7,
  request_id: null,
  filename: 'bracket.gcode.3mf',
  plate: 1,
  status: 'QUEUED',
  queue_position: 1,
  on_hold: true,
  preflight: 'passed',
  cancel_requested: false,
  failure_reason: null,
  outcome: null,
  requeued_from: null,
  has_thumbnail: false,
  estimated_time_s: null,
  weight_grams: null,
  plate_type: null,
  nozzle_diameter: null,
  printer_model_id: null,
  printer_model: null,
  md5: null,
  filaments: [],
  objects: [],
  created_at: '2026-12-19T08:00:00.000Z',
  updated_at: '2026-12-19T08:00:00.000Z',
  started_at: null,
  finished_at: null,
  preflight_fingerprint: 'a1.b2.c3',
  power_off_after: false,
};

/** A job of a bridge from before the switch. */
const OLDER: BridgeJob = { ...JOB, power_off_after: undefined };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

interface Call {
  method: string | undefined;
  path: string;
  body: unknown;
}

function recorder(answer: (call: Call) => Response) {
  const calls: Call[] = [];
  const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const call = {
      method: init.method,
      path: new URL(String(input)).pathname,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
    };
    calls.push(call);
    return answer(call);
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

describe('the job field power_off_after', () => {
  const samples: [string, unknown][] = [
    ['on', { ...JOB, power_off_after: true }],
    ['off', JOB],
    ['an older bridge: absent', OLDER],
    ['not a boolean', { ...JOB, power_off_after: 'yes' }],
    ['null', { ...JOB, power_off_after: null }],
  ];
  it.each(samples)('the job guard agrees with the zod schema: %s', (_name, sample) => {
    expect(isBridgeJob(sample)).toBe(BridgeJobSchema.safeParse(sample).success);
  });
});

describe('the switch is offered', () => {
  it('with a plug, for a job that carries the field and has not ended', () => {
    expect(powerOffAfterOffered(JOB, true)).toBe(true);
    const released: BridgeJob = { ...JOB, on_hold: false };
    expect(powerOffAfterOffered(released, true)).toBe(true);
    for (const status of ['UPLOADING', 'STARTING', 'PRINTING', 'PAUSED']) {
      expect(powerOffAfterOffered({ ...JOB, status, power_off_after: true }, true)).toBe(true);
    }
  });

  it('not without a plug, on an older bridge, for an ended job or a status the app does not know', () => {
    expect(powerOffAfterOffered(JOB, false)).toBe(false);
    expect(powerOffAfterOffered(OLDER, true)).toBe(false);
    for (const status of ['COMPLETED', 'FAILED', 'CANCELLED', 'PARKED_SOMEHOW']) {
      expect(powerOffAfterOffered({ ...JOB, status }, true)).toBe(false);
    }
  });
});

describe('what a release sends', () => {
  it('the choice of the sheet, else the job value (off for a new job)', () => {
    expect(releasePowerOffAfter(JOB, true, null)).toBe(false);
    expect(releasePowerOffAfter(JOB, true, true)).toBe(true);
    expect(releasePowerOffAfter({ ...JOB, power_off_after: true }, true, null)).toBe(true);
    expect(releasePowerOffAfter({ ...JOB, power_off_after: true }, true, false)).toBe(false);
  });

  it('nothing when the switch was not shown: no plug, or an older bridge with its strict body', () => {
    expect(releasePowerOffAfter(JOB, false, true)).toBeUndefined();
    expect(releasePowerOffAfter(OLDER, true, true)).toBeUndefined();
  });

  it('builds the body with the fingerprint, the switch, both or neither', () => {
    expect(releaseRequestBody('a1', true)).toEqual({ preflight_fingerprint: 'a1', power_off_after: true });
    expect(releaseRequestBody(undefined, false)).toEqual({ power_off_after: false });
    expect(releaseRequestBody('a1')).toEqual({ preflight_fingerprint: 'a1' });
    expect(releaseRequestBody(undefined, undefined)).toBeUndefined();
    expect(BridgeReleaseRequestSchema.safeParse(releaseRequestBody('a1', true)).success).toBe(true);
    expect(BridgeReleaseRequestSchema.safeParse(releaseRequestBody(undefined, false)).success).toBe(true);
  });

  it('posts the switch with the release only when given', async () => {
    const { calls, fetch } = recorder(() => json(200, { ...JOB, on_hold: false, power_off_after: true }));
    await bridgeApi.releaseJob(SETTINGS, 7, 'a1.b2.c3', { fetch, powerOffAfter: true });
    await bridgeApi.releaseJob(SETTINGS, 7, 'a1.b2.c3', { fetch });
    expect(calls).toEqual([
      {
        method: 'POST',
        path: '/api/jobs/7/release',
        body: { preflight_fingerprint: 'a1.b2.c3', power_off_after: true },
      },
      { method: 'POST', path: '/api/jobs/7/release', body: { preflight_fingerprint: 'a1.b2.c3' } },
    ]);
  });
});

describe('changing the switch of a job', () => {
  it('puts the value and reads the job back', async () => {
    const { calls, fetch } = recorder(() => json(200, { ...JOB, status: 'PRINTING', power_off_after: true }));
    const job = await bridgeApi.setJobPowerOffAfter(SETTINGS, 7, true, { fetch });
    expect(job.power_off_after).toBe(true);
    expect(calls).toEqual([{ method: 'PUT', path: '/api/jobs/7/power-off-after', body: { value: true } }]);
    expect(BridgeJobPowerOffAfterRequestSchema.safeParse(calls[0]?.body).success).toBe(true);
  });

  it("shows the bridge's text for an ended job", async () => {
    const message = 'This job has ended: power off after the print can no longer be changed.';
    const { fetch } = recorder(() => json(409, { error: { code: 'conflict', message } }));
    const error = await bridgeApi.setJobPowerOffAfter(SETTINGS, 7, false, { fetch }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BridgeError);
    expect((error as BridgeError).status).toBe(409);
    expect((error as BridgeError).message).toBe(message);
  });

  it('shows the value on its way for its own job only', () => {
    expect(powerOffAfterShown(JOB, undefined)).toBe(false);
    expect(powerOffAfterShown(JOB, { id: 7, value: true })).toBe(true);
    expect(powerOffAfterShown(JOB, { id: 8, value: true })).toBe(false);
    expect(powerOffAfterShown({ ...JOB, power_off_after: true }, undefined)).toBe(true);
    expect(powerOffAfterShown(OLDER, undefined)).toBe(false);
  });
});

describe('the off is skipped while another job follows', () => {
  const printing: BridgeJob = { ...JOB, id: 7, status: 'PRINTING', queue_position: null, on_hold: false };
  const held: BridgeJob = { ...JOB, id: 8, queue_position: 1 };
  const released: BridgeJob = { ...JOB, id: 9, queue_position: 2, on_hold: false };
  const ended: BridgeJob = { ...JOB, id: 10, status: 'COMPLETED', queue_position: null, on_hold: false };

  it('says so when another job is released and waits', () => {
    expect(otherJobReleased([printing, held, released], printing)).toBe(true);
    expect(otherJobReleased([printing, released], released)).toBe(false);
  });

  it('not for jobs on hold, ended jobs or the job itself', () => {
    expect(otherJobReleased([printing, held, ended], printing)).toBe(false);
    expect(otherJobReleased([printing], printing)).toBe(false);
    expect(otherJobReleased([], printing)).toBe(false);
  });

  it('for a queued job only a released job behind it counts, not one ahead of it', () => {
    const ahead: BridgeJob = { ...JOB, id: 11, queue_position: 1, on_hold: false };
    const mine: BridgeJob = { ...JOB, id: 12, queue_position: 2, on_hold: false };
    const behind: BridgeJob = { ...JOB, id: 13, queue_position: 3, on_hold: false };
    expect(otherJobReleased([ahead, mine], mine)).toBe(false);
    expect(otherJobReleased([ahead, mine, behind], mine)).toBe(true);
    expect(otherJobReleased([mine, { ...behind, on_hold: true }], mine)).toBe(false);
    // The job at work: every other released job counts, wherever it stands.
    expect(otherJobReleased([printing, ahead], printing)).toBe(true);
  });
});

describe('the texts', () => {
  it('name the switch and its hint in both languages', () => {
    expect(en.plug.powerOffAfter).toBe('Power off after the print');
    expect(de.plug.powerOffAfter).toBe('Nach dem Druck ausschalten');
    expect(de.plug.powerOffAfterHint).toBe('Schaltet ab, sobald die Düse abgekühlt ist.');
    expect(en.plug.powerOffAfterSkipped).toBe('Skipped while another job is released to follow.');
    expect(de.plug.powerOffAfterSkipped).toBe(
      'Wird übersprungen, solange danach ein Auftrag freigegeben ist.',
    );
    expect(de.plug.offWarning.off_job_active).not.toMatch(/\bJob\b/);
    expect(de.plug.powerOffAfterQueueOnly).toBe('Nur für Aufträge aus der Warteschlange.');
    expect(en.plug.powerOffAfterQueueOnly).toBe('Only for jobs from the queue.');
  });

  it("say the plug's high power as the bridge does (more than 60 W in the last 3 min)", () => {
    expect(en.plug.offWarning.off_power_high).toBe(
      'The printer draws a lot of power – it may be heating or printing.',
    );
    expect(de.plug.offWarning.off_power_high).toBe(
      'Der Drucker zieht viel Strom – er heizt oder druckt vielleicht.',
    );
  });
});
