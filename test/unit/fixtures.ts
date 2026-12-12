import type { Job } from '../../src/shared/schemas';

let nextId = 100;

/** Auftrag mit sinnvollen Standardwerten für Unit-Tests. */
export function makeJob(overrides: Partial<Job> = {}): Job {
  const id = overrides.id ?? nextId++;
  return {
    id,
    user_id: 2,
    user_name: 'Max',
    printer: '3d',
    status: 'queued',
    title: `Auftrag ${id}`,
    description: 'Beschreibung',
    links: [],
    quantity: 1,
    material: null,
    color: null,
    color_hex: null,
    spool_id: null,
    filament_used_g: null,
    filament_cost_eur: null,
    filament_deducted: false,
    paper_size: null,
    color_mode: null,
    duplex: null,
    needed_by: null,
    queue_position: 1,
    via_api: false,
    files: [],
    comment_count: 0,
    unread_count: 0,
    last_activity_at: '2026-12-10T10:00:00Z',
    created_at: '2026-12-10T10:00:00Z',
    updated_at: '2026-12-10T10:00:00Z',
    status_changed_at: '2026-12-10T10:00:00Z',
    started_at: null,
    finished_at: null,
    ...overrides,
  };
}
