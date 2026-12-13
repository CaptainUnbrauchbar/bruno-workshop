import { createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { Backup, ErrorResponse, Export } from '../../src/shared/schemas';
import worker from '../../src/worker/index';
import { BACKUP_KEEP, createBackup, listBackups } from '../../src/worker/services/backups';
import { api, json } from './helpers';

describe('Backups', () => {
  it('POST /api/backups sichert sofort; Liste und Download liefern es', async () => {
    const res = await api('/api/backups', { method: 'POST' });
    expect(res.status).toBe(201);
    const backup = await json<Backup>(res);
    expect(backup.name).toMatch(/^inventar-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.json$/);
    expect(backup.size).toBeGreaterThan(1000);

    const { backups } = await json<{ backups: Backup[] }>(await api('/api/backups'));
    expect(backups).toEqual([backup]);

    const download = await api(`/api/backups/${backup.name}`);
    expect(download.status).toBe(200);
    expect(download.headers.get('Content-Disposition')).toBe(`attachment; filename="${backup.name}"`);
    const data = await json<Export>(download);
    expect(data.locations).toHaveLength(3);
    expect(data.categories).toHaveLength(10);
    expect(data.items).toHaveLength(8);
  });

  it(`behält nur die neuesten ${BACKUP_KEEP}`, async () => {
    for (let day = 1; day <= 7; day++) {
      await createBackup(env.DB, env.IMAGES, new Date(Date.UTC(2026, 11, day, 3, 0, 0)));
    }
    const names = (await listBackups(env.IMAGES)).map((b) => b.name);
    expect(names).toEqual([
      'inventar-2026-12-07T03-00-00Z.json',
      'inventar-2026-12-06T03-00-00Z.json',
      'inventar-2026-12-05T03-00-00Z.json',
      'inventar-2026-12-04T03-00-00Z.json',
      'inventar-2026-12-03T03-00-00Z.json',
    ]);
    expect(await env.IMAGES.head('backups/inventar-2026-12-01T03-00-00Z.json')).toBeNull();
  });

  it('der Cron-Trigger legt ein Backup mit seinem Zeitpunkt an', async () => {
    const controller = createScheduledController({
      scheduledTime: Date.UTC(2026, 11, 13, 3, 0, 0),
      cron: '0 3 * * SUN',
    });
    // Der Handler wartet selbst auf das Backup (kein waitUntil), daher ohne ExecutionContext.
    await worker.scheduled(controller, env);
    expect((await listBackups(env.IMAGES)).map((b) => b.name)).toEqual([
      'inventar-2026-12-13T03-00-00Z.json',
    ]);
  });

  it('unbekannte oder ungültige Namen → 404; Backups sind nicht über die Bild-Route lesbar', async () => {
    const { name } = await json<Backup>(await api('/api/backups', { method: 'POST' }));
    for (const path of [
      '/api/backups/gibt-es-nicht.json',
      '/api/backups/..%2Fitems',
      `/api/images/backups/${name}`,
    ]) {
      const res = await api(path);
      expect(res.status, path).toBe(404);
      expect((await json<ErrorResponse>(res)).error.code).toBe('not_found');
    }
  });
});
