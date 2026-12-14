// Filament in jobs: the spool of a job, and the checks when the usage is recorded. The spools themselves (the
// picker, their photos, the deduction from the inventory): inventory/spools.test.ts.
import { describe, expect, it } from 'vitest';
import type { Job } from '../../src/shared/schemas';
import { call, json, loginAs } from './helpers';

const patch = (cookie: string, id: number, body: unknown) =>
  call(`/api/admin/jobs/${id}`, { method: 'PATCH', cookie, body });

describe('spool in a job', () => {
  it('3D stores the spool and the colour value, paper drops them', async () => {
    const cookie = await loginAs('max');
    const job = await json<Job>(
      await call('/api/jobs', {
        method: 'POST',
        cookie,
        body: {
          printer: '3d',
          title: 'Clip',
          description: 'x',
          material: 'PLA',
          color: 'Schwarz',
          spool_id: 7,
          color_hex: '#1a1a1a',
        },
      }),
    );
    expect(job).toMatchObject({ spool_id: 7, color_hex: '#1A1A1A' });

    const paper = await json<Job>(
      await call(`/api/jobs/${job.id}`, {
        method: 'PATCH',
        cookie,
        body: { printer: 'paper', paper_size: 'A4' },
      }),
    );
    expect(paper).toMatchObject({ spool_id: null, color_hex: null, material: null });

    const bad = await call('/api/jobs', {
      method: 'POST',
      cookie,
      body: { printer: '3d', title: 'x', description: 'x', color_hex: 'schwarz' },
    });
    expect(bad.status).toBe(400);
  });
});

describe('usage when a job is marked done', () => {
  it('without a spool: cost from the typical price of the material, nothing deducted', async () => {
    const admin = await loginAs('admin');
    const job = await json<Job>(
      await call('/api/admin/jobs/3', {
        method: 'PATCH',
        cookie: admin,
        body: { status: 'done', filament: { spool_id: null, grams: 10, deduct: false } },
      }),
    );
    expect(job).toMatchObject({ filament_used_g: 10, filament_cost_eur: 0.2, filament_deducted: false });
  });

  it('checks the input: paper, missing spool, unknown spool', async () => {
    const admin = await loginAs('admin');
    expect((await patch(admin, 5, { filament: { spool_id: null, grams: 5, deduct: false } })).status).toBe(
      400,
    );
    expect((await patch(admin, 1, { filament: { spool_id: null, grams: 5, deduct: true } })).status).toBe(
      400,
    );
    expect((await patch(admin, 1, { filament: { spool_id: 99, grams: 5, deduct: true } })).status).toBe(400);
    expect((await patch(admin, 1, { filament: { spool_id: 7, grams: -1, deduct: false } })).status).toBe(400);
  });
});
