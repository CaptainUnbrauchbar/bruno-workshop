// The cards of My jobs and the admin queue: a request that prints shows how far the print is and how long it still
// takes, from the same small answer its page reads (`GET /api/jobs/{id}/progress`). Only such a request is asked
// about, and a figure that is no longer a fact is not shown.
import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../src/client/api/client';
import { JobCard } from '../../src/client/components/JobCard';
import type { RequestProgress } from '../../src/shared/requestProgress';
import type { Job } from '../../src/shared/schemas';
import { renderApp, settle, useLanguage } from './harness';

const job = (changes: Partial<Job> = {}): Job =>
  ({
    id: 3,
    title: 'Clip',
    printer: '3d',
    status: 'printing',
    queue_position: null,
    quantity: 1,
    files: [],
    user_name: 'Lena',
    unread_count: 0,
    comment_count: 0,
    created_at: '2026-12-23T08:00:00Z',
    status_changed_at: '2026-12-23T08:00:00Z',
    ...changes,
  }) as unknown as Job;

const live = (
  progress: Partial<NonNullable<RequestProgress['progress']>> | null = {},
  more: Partial<RequestProgress> = {},
): RequestProgress =>
  ({
    status: 'printing',
    age_seconds: 5,
    plate: 1,
    plates_done: 0,
    revision: 'a',
    progress: progress && {
      state: 'printing',
      percent: 62,
      layer: 10,
      total_layers: 20,
      remaining_minutes: 80,
      received_at: '2026-12-23T09:00:00Z',
      stale: false,
      ...progress,
    },
    ...more,
  }) as RequestProgress;

const jobProgress = vi.fn<(id: number) => Promise<RequestProgress>>();
beforeEach(() => {
  useLanguage('en');
  jobProgress.mockReset().mockResolvedValue(live());
  vi.spyOn(api, 'jobProgress').mockImplementation(jobProgress);
});

async function card(of: Job, admin = false) {
  renderApp(<JobCard job={of} to="/job/3" showOwner={admin} adminActions={admin} />);
  await settle();
  return document.querySelector('article')!;
}
const plate = () => document.querySelector<HTMLElement>('.plate')!;

describe('the card of a request that prints', () => {
  it.each([
    ['en', false, '62%', '1 h 20 min left'],
    ['de', true, '62 %', 'noch 1 h 20 min'],
  ] as const)('shows percent and time left (%s, admin: %s)', async (lang, admin, percent, left) => {
    useLanguage(lang);
    const shown = await card(job(), admin);
    expect(screen.getByText(percent)).toBeTruthy();
    expect(screen.getByText(left)).toBeTruthy();
    expect(plate().style.getPropertyValue('--p')).toBe('62%');
    expect(plate().className).not.toContain('plate-run');
    // No layer, no end time, no plate: those stand on the request's page.
    expect(shown.textContent).not.toMatch(/10 \/ 20|09:|Plate|Platte/);
    expect(jobProgress).toHaveBeenCalledExactlyOnceWith(3);
  });

  it('says that the print is paused, without a time left', async () => {
    jobProgress.mockResolvedValue(live({ state: 'paused', percent: 41 }));
    const shown = await card(job());
    expect(screen.getByText('41%')).toBeTruthy();
    expect(screen.getByText('paused')).toBeTruthy();
    expect(shown.textContent).not.toContain('left');
  });

  it('says that the print is being prepared, without figures', async () => {
    jobProgress.mockResolvedValue(live({ state: 'preparing', percent: 0 }));
    const shown = await card(job());
    expect(screen.getByText('preparing')).toBeTruthy();
    expect(shown.textContent).not.toContain('%');
  });

  it.each([
    ['old values', live({ stale: true })],
    ['no values', live(null)],
    ['a finished plate, while the request still prints', live({ state: 'finished', percent: 100 })],
    ['a request that is ready meanwhile', live({}, { status: 'done' })],
  ])('stays as it was with %s', async (_name, answer) => {
    jobProgress.mockResolvedValue(answer);
    const shown = await card(job());
    expect(shown.textContent).not.toMatch(/%|left|finished/);
    expect(plate().className).toContain('plate-run');
  });

  it('stays as it was when the answer does not come', async () => {
    jobProgress.mockRejectedValue(new Error('offline'));
    await card(job());
    expect(plate().className).toContain('plate-run');
  });
});

it('asks for no other request', async () => {
  for (const other of [
    job({ status: 'queued', queue_position: 2 }),
    job({ status: 'done' }),
    job({ status: 'picked_up' }),
    job({ printer: 'paper' }),
  ])
    await card(other);
  expect(jobProgress).not.toHaveBeenCalled();
});
