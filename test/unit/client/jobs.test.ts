import { describe, expect, it } from 'vitest';
import type { QueueSummary } from '../../../src/shared/schemas';
import {
  countByStatusFilter,
  describeDue,
  displayColor,
  displayMaterial,
  dueTone,
  filterAdminJobs,
  groupMyJobs,
  positionSentence,
  positionText,
  sortForQueue,
} from '../../../src/client/lib/jobs';
import { makeJob } from '../fixtures';
import { DE, EN } from './messages';

const queues: QueueSummary = { '3d': { waiting: 5, printing: 1 }, paper: { waiting: 1, printing: 0 } };

describe('groupMyJobs', () => {
  it('open: ready for pickup → printing → waiting by position; done: newest first', () => {
    const jobs = [
      makeJob({ id: 1, status: 'queued', queue_position: 3 }),
      makeJob({ id: 2, status: 'picked_up', status_changed_at: '2026-12-01T00:00:00Z' }),
      makeJob({ id: 3, status: 'done' }),
      makeJob({ id: 4, status: 'queued', queue_position: 1 }),
      makeJob({ id: 5, status: 'printing', queue_position: null }),
      makeJob({ id: 6, status: 'rejected', status_changed_at: '2026-12-05T00:00:00Z' }),
    ];
    const { open, closed } = groupMyJobs(jobs);
    expect(open.map((j) => j.id)).toEqual([3, 5, 4, 1]);
    expect(closed.map((j) => j.id)).toEqual([6, 2]);
  });
});

describe('sortForQueue and filterAdminJobs', () => {
  const jobs = [
    makeJob({ id: 1, status: 'done', status_changed_at: '2026-12-02T00:00:00Z' }),
    makeJob({ id: 2, status: 'queued', queue_position: 2, user_name: 'Lea', title: 'Rollo-Clip' }),
    makeJob({ id: 3, status: 'printing', queue_position: null }),
    makeJob({ id: 4, status: 'queued', queue_position: 1 }),
    makeJob({ id: 5, status: 'done', status_changed_at: '2026-12-01T00:00:00Z' }),
    makeJob({ id: 6, status: 'picked_up', printer: 'paper', queue_position: null }),
    makeJob({ id: 7, status: 'queued', printer: 'paper', queue_position: 1, material: 'PETG' }),
  ];

  it('printing → waiting by position → ready for pickup (oldest first) → archive', () => {
    expect(sortForQueue(jobs).map((j) => j.id)).toEqual([3, 4, 7, 2, 5, 1, 6]);
  });

  it('filters by printer, status and search words', () => {
    expect(filterAdminJobs(jobs, { printer: '3d', status: 'open', q: '' }).map((j) => j.id)).toEqual([
      3, 4, 2, 5, 1,
    ]);
    expect(filterAdminJobs(jobs, { printer: 'all', status: 'closed', q: '' }).map((j) => j.id)).toEqual([6]);
    expect(
      filterAdminJobs(jobs, { printer: 'all', status: 'open', q: 'lea rollo' }).map((j) => j.id),
    ).toEqual([2]);
    expect(filterAdminJobs(jobs, { printer: 'all', status: 'open', q: 'petg' }).map((j) => j.id)).toEqual([
      7,
    ]);
    expect(filterAdminJobs(jobs, { printer: 'all', status: 'open', q: '#4' }).map((j) => j.id)).toEqual([4]);
  });

  it('counts per status filter', () => {
    expect(countByStatusFilter(jobs, 'all')).toEqual({ open: 6, queued: 3, printing: 1, done: 2, closed: 1 });
    expect(countByStatusFilter(jobs, 'paper')).toEqual({
      open: 1,
      queued: 1,
      printing: 0,
      done: 0,
      closed: 1,
    });
  });
});

describe('texts for the position', () => {
  it('positionText', () => {
    expect(positionText(makeJob({ queue_position: 2 }), queues, DE)).toBe('Platz 2 von 5');
    expect(positionText(makeJob({ queue_position: 2 }), undefined, DE)).toBe('Platz 2');
    expect(positionText(makeJob({ status: 'printing', queue_position: null }), queues, DE)).toBe(
      'Wird gerade gedruckt',
    );
    expect(positionText(makeJob({ status: 'done', queue_position: null }), queues, DE)).toBe(
      'Fertig – bereit zum Abholen',
    );
    expect(positionText(makeJob({ queue_position: 2 }), queues, EN)).toBe('Place 2 of 5');
  });

  it('positionSentence', () => {
    expect(positionSentence(makeJob({ queue_position: 1 }), queues, DE)).toBe(
      'Platz 1 von 5 beim 3D-Druck. Du bist als Nächstes dran, einer wird gerade gedruckt.',
    );
    expect(positionSentence(makeJob({ queue_position: 3, printer: 'paper' }), queues, DE)).toBe(
      'Platz 3 von 1 beim Papierdruck. 2 Aufträge sind vor dir.',
    );
    expect(positionSentence(makeJob({ queue_position: 1 }), queues, DE, false)).toBe(
      'Platz 1 von 5 beim 3D-Druck. Als Nächstes dran, einer wird gerade gedruckt.',
    );
    expect(positionSentence(makeJob({ queue_position: 5, via_api: true }), queues, DE)).toBe(
      'Platz 5 von 5 beim 3D-Druck. 4 Aufträge sind vor dir, einer wird gerade gedruckt. ' +
        'Über die API eingereicht: Neue Aufträge aus der App haben Vorrang.',
    );
  });
});

describe('requested date', () => {
  const now = new Date(2026, 11, 12, 15, 30);
  it('describeDue in both languages', () => {
    expect(describeDue('2026-12-12', DE, now)).toBe('heute');
    expect(describeDue('2026-12-13', DE, now)).toBe('morgen');
    expect(describeDue('2026-12-17', DE, now)).toBe('in 5 Tagen');
    expect(describeDue('2026-12-11', DE, now)).toBe('seit gestern überfällig');
    expect(describeDue('2026-12-09', DE, now)).toBe('seit 3 Tagen überfällig');
    expect(describeDue('2026-12-13', EN, now)).toBe('tomorrow');
    expect(describeDue('2026-12-09', EN, now)).toBe('overdue for 3 days');
  });
});

describe('codes for material and colour', () => {
  it('are shown translated, everything else as entered', () => {
    expect(displayMaterial('undecided', DE)).toBe('Keine Ahnung');
    expect(displayMaterial('any', EN)).toBe('Doesn’t matter');
    expect(displayMaterial('PETG Matte', DE)).toBe('PETG Matte');
    expect(displayColor('any', DE)).toBe('egal');
    expect(displayColor('Schwarz', EN)).toBe('Schwarz');
  });
});

describe('dueTone', () => {
  const now = new Date(2026, 11, 12, 12);
  it('overdue, soon, normal; not for finished jobs', () => {
    expect(dueTone({ needed_by: '2026-12-11', status: 'queued' }, now)).toBe('overdue');
    expect(dueTone({ needed_by: '2026-12-14', status: 'printing' }, now)).toBe('soon');
    expect(dueTone({ needed_by: '2026-12-20', status: 'queued' }, now)).toBe('normal');
    expect(dueTone({ needed_by: '2026-12-11', status: 'done' }, now)).toBeNull();
    expect(dueTone({ needed_by: '2026-12-11', status: 'picked_up' }, now)).toBeNull();
    expect(dueTone({ needed_by: null, status: 'queued' }, now)).toBeNull();
  });
});
