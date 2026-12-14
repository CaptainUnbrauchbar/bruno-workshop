// Pflege: Dateien nach der Aufbewahrungsfrist löschen (Auftrag bleibt), von Hand löschen, Speicher, Backups.
import { createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { Backup, Export, Job, JobFile, PurgeResult, Storage } from '../../src/shared/schemas';
import worker from '../../src/worker/index';
import { SAMPLE, call, json, loginAs, upload } from './helpers';

async function runCron(isoTime: string): Promise<void> {
  await worker.scheduled(
    createScheduledController({ scheduledTime: new Date(isoTime), cron: '30 3 * * *' }),
    env,
  );
}

/** Admin lädt je eine Datei zu den Aufträgen hoch (Admins dürfen alles). */
async function seedFiles(admin: string): Promise<Record<number, JobFile>> {
  const files: Record<number, JobFile> = {};
  for (const id of [2, 6, 7, 8]) {
    files[id] = await json<JobFile>(await upload(id, admin, 'model', `teil-${id}.stl`, SAMPLE.stl));
  }
  return files;
}

describe('Aufbewahrungsfrist', () => {
  it('Cron löscht Dateien abgeschlossener Aufträge nach 90 Tagen, die Aufträge bleiben', async () => {
    const admin = await loginAs('admin');
    const files = await seedFiles(admin);

    // 89 Tage nach Abschluss von #7 (2026-12-04): noch nichts
    await runCron('2027-03-03T03:30:00Z');
    expect((await json<Job>(await call('/api/jobs/7', { cookie: admin }))).files[0]?.deleted_at).toBeNull();

    // 2027-03-07 (Sonntag): #7 und #8 sind fällig, #6 (abholbereit) und #2 (wartet) nicht
    await runCron('2027-03-07T03:30:00Z');
    const job7 = await json<Job>(await call('/api/jobs/7', { cookie: admin }));
    expect(job7.status).toBe('picked_up');
    expect(job7.files[0]?.deleted_at).toBe('2027-03-07T03:30:00Z');
    expect((await json<Job>(await call('/api/jobs/8', { cookie: admin }))).files[0]?.deleted_at).toBeTruthy();
    expect((await json<Job>(await call('/api/jobs/6', { cookie: admin }))).files[0]?.deleted_at).toBeNull();
    expect((await json<Job>(await call('/api/jobs/2', { cookie: admin }))).files[0]?.deleted_at).toBeNull();

    const gone = await call(files[7]?.url ?? '', { cookie: admin });
    expect(gone.status).toBe(404);
    expect((await env.FILES.list({ prefix: 'jobs/7/' })).objects).toHaveLength(0);
    expect((await env.FILES.list({ prefix: 'jobs/2/' })).objects).toHaveLength(1);

    // Sonntag → Backup angelegt
    const { backups } = await json<{ backups: Backup[] }>(
      await call('/api/admin/backups', { cookie: admin }),
    );
    expect(backups.map((b) => b.name)).toEqual(['druckwarteschlange-2027-03-07T03-30-00Z.json']);
  });

  it('Speicher: belegt und fällig, Aufräumen von Hand', async () => {
    const admin = await loginAs('admin');
    await seedFiles(admin);
    const storage = await json<Storage>(await call('/api/admin/storage', { cookie: admin }));
    expect(storage).toMatchObject({
      files: 4,
      bytes: 4 * SAMPLE.stl.length,
      purgeable_files: 0,
      retention_days: 90,
    });

    // Frist für #8 künstlich ablaufen lassen
    await env.DB.prepare("UPDATE jobs SET status_changed_at = '2026-01-01T00:00:00Z' WHERE id = 8").run();
    expect((await json<Storage>(await call('/api/admin/storage', { cookie: admin }))).purgeable_files).toBe(
      1,
    );
    const purged = await json<PurgeResult>(
      await call('/api/admin/storage/purge', { method: 'POST', cookie: admin }),
    );
    expect(purged).toEqual({ files: 1, bytes: SAMPLE.stl.length });
    expect((await json<Storage>(await call('/api/admin/storage', { cookie: admin }))).files).toBe(3);
  });

  it('Dateien eines Auftrags sofort löschen: nur erledigte, nur Admins', async () => {
    const admin = await loginAs('admin');
    await seedFiles(admin);
    const res = await call('/api/admin/jobs/6/files', { method: 'DELETE', cookie: admin });
    expect(res.status).toBe(200);
    expect(await json<PurgeResult>(res)).toEqual({ files: 1, bytes: SAMPLE.stl.length });
    const job6 = await json<Job>(await call('/api/jobs/6', { cookie: admin }));
    expect(job6.files).toHaveLength(1);
    expect(job6.files[0]?.deleted_at).toBeTruthy();

    expect((await call('/api/admin/jobs/2/files', { method: 'DELETE', cookie: admin })).status).toBe(400);
    expect(
      (await call('/api/admin/jobs/6/files', { method: 'DELETE', cookie: await loginAs('max') })).status,
    ).toBe(403);
  });
});

describe('Export und Backups', () => {
  it('Export enthält Nutzer ohne PINs, Aufträge und Verlauf', async () => {
    const admin = await loginAs('admin');
    const res = await call('/api/admin/export', { cookie: admin });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Disposition')).toMatch(/^attachment; filename="druckwarteschlange-/);
    const data = await json<Export>(res);
    expect(data.users).toHaveLength(4);
    expect(JSON.stringify(data)).not.toContain('pbkdf2');
    expect(data.jobs).toHaveLength(8);
    expect(data.events).toHaveLength(7);
    // The inventory is part of the same export, with the counters of its tables.
    expect(data.inventory.locations).toHaveLength(3);
    expect(data.inventory.categories).toHaveLength(10);
    expect(data.inventory.items).toHaveLength(8);
    expect(data.inventory.sequences).toEqual({ locations: 3, categories: 10, items: 8 });
    expect((await call('/api/admin/export', { cookie: await loginAs('max') })).status).toBe(403);
  });

  it('Backup anlegen, auflisten, herunterladen; ungültige Namen 404', async () => {
    const admin = await loginAs('admin');
    const created = await json<Backup>(await call('/api/admin/backups', { method: 'POST', cookie: admin }));
    expect(created.name).toMatch(/^druckwarteschlange-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.json$/);
    const download = await call(`/api/admin/backups/${created.name}`, { cookie: admin });
    expect(download.status).toBe(200);
    expect((await json<Export>(download)).jobs).toHaveLength(8);
    expect((await call('/api/admin/backups/..%2Fjobs%2Fx.json', { cookie: admin })).status).toBe(404);
  });

  it('the weekly backup covers the inventory and can be restored through the import', async () => {
    const admin = await loginAs('admin');
    await runCron('2027-03-07T03:30:00Z'); // a Sunday
    const { backups } = await json<{ backups: Backup[] }>(
      await call('/api/admin/backups', { cookie: admin }),
    );
    const backup = await json<Export>(
      await call(`/api/admin/backups/${backups[0]?.name}`, { cookie: admin }),
    );
    expect(backup.jobs).toHaveLength(8);
    expect(backup.inventory.items.map((i) => i.id)).toEqual(expect.arrayContaining([1, 2, 3, 4, 5, 6, 7, 8]));

    // Something gets lost after the backup ...
    expect((await call('/api/admin/inventory/items/7', { method: 'DELETE', cookie: admin })).status).toBe(
      204,
    );
    // ... and comes back with the file as it was stored, ID included.
    const restored = await call('/api/admin/inventory/import?replace=true', {
      method: 'POST',
      cookie: admin,
      body: backup,
    });
    expect(restored.status).toBe(200);
    const item = await call('/api/admin/inventory/items/7', { cookie: admin });
    expect(await json<{ name: string }>(item)).toMatchObject({ name: 'PETG Schwarz' });
    // The inventory's own cron and backup routes are gone: nothing is written into the bucket of the photos.
    expect((await env.IMAGES.list({ prefix: 'backups/' })).objects).toHaveLength(0);
  });

  it('behält die neuesten 5 Backups', async () => {
    // Sieben Sonntage ab 2027-01-03
    for (let week = 0; week < 7; week++) {
      await runCron(new Date(Date.UTC(2027, 0, 3 + week * 7, 3, 30)).toISOString());
    }
    const { backups } = await json<{ backups: Backup[] }>(
      await call('/api/admin/backups', { cookie: await loginAs('admin') }),
    );
    expect(backups.map((b) => b.name.slice(19, 29))).toEqual([
      '2027-02-14',
      '2027-02-07',
      '2027-01-31',
      '2027-01-24',
      '2027-01-17',
    ]);
  });
});
