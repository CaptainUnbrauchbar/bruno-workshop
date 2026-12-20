import { describe, expect, it } from 'vitest';
import { linkPreview, readRecords, totalOf } from '../../../src/client/lib/bridgeRecordsPreview';

const event = (request_id: number | null) => ({ id: crypto.randomUUID(), type: 'job_started', request_id });
const machineJob = (request_id: number) => ({ request_id, job_id: 41 });
const booking = (request_id: number | null) => ({ id: crypto.randomUUID(), request_id, grams: 12 });

const backup = (bridge: unknown, jobs: unknown = undefined) => ({
  exported_at: '2026-12-13T03:30:00Z',
  users: [],
  jobs,
  inventory: { locations: [], categories: [], items: [] },
  bridge,
});

describe('reading the printer’s records of a file', () => {
  it('counts the events, print jobs and bookings of the part `bridge`', () => {
    const read = readRecords(
      backup(
        {
          events: [event(1), event(2), event(null)],
          jobs: [machineJob(1)],
          bookings: [booking(1), booking(null)],
        },
        [{ id: 1, created_at: '2026-12-10T09:00:00Z' }],
      ),
    );
    if (read.state !== 'found') throw new Error('the file has records');
    expect(read.preview.counts).toEqual({ events: 3, jobs: 1, bookings: 2 });
    // Only what names a job can keep or lose it.
    expect(read.preview.named).toHaveLength(4);
    expect(read.preview.requests.get(1)).toBe('2026-12-10T09:00:00Z');
  });

  it('a file without the part has none; a part of another shape is malformed', () => {
    expect(readRecords(backup(undefined))).toEqual({ state: 'none' });
    expect(readRecords(backup(null))).toEqual({ state: 'none' });
    // The export of the former inventory app, and something that is no object at all.
    expect(readRecords({ locations: [], categories: [], items: [] })).toEqual({ state: 'none' });
    expect(readRecords([1, 2])).toEqual({ state: 'none' });
    expect(readRecords(backup({ events: [] }))).toEqual({ state: 'malformed' });
    expect(readRecords(backup('events'))).toEqual({ state: 'malformed' });
  });
});

describe('which records keep their job', () => {
  const file = readRecords(
    backup(
      {
        events: [event(1), event(2), event(3), event(null)],
        jobs: [machineJob(1), machineJob(3)],
        bookings: [booking(1), booking(3)],
      },
      [
        { id: 1, created_at: '2026-12-10T09:00:00Z' },
        { id: 2, created_at: '2026-12-11T09:00:00Z' },
        { id: 3, created_at: '2026-12-12T09:00:00Z' },
      ],
    ),
  );
  if (file.state !== 'found') throw new Error('the file has records');

  it('the same id with the same creation time: kept; another job under that id or none: not', () => {
    const here = [
      { id: 1, created_at: '2026-12-10T09:00:00Z' },
      // Job 2 of this app is another job than job 2 of the file (a database set up anew).
      { id: 2, created_at: '2026-12-18T10:00:00Z' },
    ];
    const { linked, unlinked } = linkPreview(file.preview, here);
    expect(linked).toEqual({ events: 1, jobs: 1, bookings: 1 });
    expect(unlinked).toEqual({ events: 2, jobs: 1, bookings: 1 });
    expect(totalOf(linked) + totalOf(unlinked)).toBe(file.preview.named.length);
  });

  it('in an app without any of the jobs, nothing keeps its job', () => {
    expect(totalOf(linkPreview(file.preview, []).linked)).toBe(0);
  });

  it('a file without its list of jobs cannot show that a job is the same', () => {
    const bare = readRecords(backup({ events: [event(1)], jobs: [], bookings: [] }));
    if (bare.state !== 'found') throw new Error('the file has records');
    expect(linkPreview(bare.preview, [{ id: 1, created_at: '2026-12-10T09:00:00Z' }]).unlinked.events).toBe(
      1,
    );
  });
});
