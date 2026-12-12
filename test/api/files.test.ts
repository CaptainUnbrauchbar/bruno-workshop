// Dateien: hochladen (STL, Foto, PDF), prüfen, ausliefern, entfernen, Rechte.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { ErrorResponse, Job, JobFile } from '../../src/shared/schemas';
import { SAMPLE, call, json, loginAs, upload } from './helpers';

describe('PUT /api/jobs/:id/files', () => {
  it('STL hochladen und herunterladen', async () => {
    const lea = await loginAs('lea');
    const res = await upload(2, lea, 'model', 'Rollo Clip.STL', SAMPLE.stl);
    expect(res.status).toBe(201);
    const file = await json<JobFile>(res);
    expect(file).toMatchObject({
      job_id: 2,
      kind: 'model',
      filename: 'Rollo Clip.STL',
      content_type: 'model/stl',
      size: SAMPLE.stl.byteLength,
      url: `/api/files/${file.id}/Rollo%20Clip.STL`,
    });

    const job = await json<Job>(await call('/api/jobs/2', { cookie: lea }));
    expect(job.files.map((f) => f.id)).toEqual([file.id]);

    const download = await call(file.url, { cookie: lea });
    expect(download.status).toBe(200);
    expect(download.headers.get('Content-Type')).toBe('model/stl');
    expect(download.headers.get('Content-Disposition')).toBe(
      `attachment; filename="Rollo Clip.STL"; filename*=UTF-8''Rollo%20Clip.STL`,
    );
    expect(download.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(SAMPLE.stl);

    const row = await env.DB.prepare('SELECT r2_key FROM job_files WHERE id = ?')
      .bind(file.id)
      .first<{ r2_key: string }>();
    expect(row?.r2_key).toMatch(/^jobs\/2\/[0-9a-f-]{36}\.stl$/);
  });

  it('Modelle: Volumen und Maße aus dem Browser werden gespeichert, bei Fotos ignoriert', async () => {
    const lea = await loginAs('lea');
    const res = await call(
      '/api/jobs/2/files?kind=model&name=clip.stl&volume_cm3=4.25&size_x=32&size_y=12&size_z=6',
      {
        method: 'PUT',
        cookie: lea,
        raw: { data: SAMPLE.stl, type: 'application/octet-stream' },
      },
    );
    expect(await json<JobFile>(res)).toMatchObject({
      volume_cm3: 4.25,
      size_mm: [32, 12, 6],
      deleted_at: null,
    });

    const partial = await call('/api/jobs/2/files?kind=model&name=b.stl&size_x=32', {
      method: 'PUT',
      cookie: lea,
      raw: { data: SAMPLE.stl, type: 'application/octet-stream' },
    });
    expect(await json<JobFile>(partial)).toMatchObject({ volume_cm3: null, size_mm: null });

    const photo = await call('/api/jobs/2/files?kind=image&name=a.webp&volume_cm3=3', {
      method: 'PUT',
      cookie: lea,
      raw: { data: SAMPLE.webp, type: 'image/webp' },
    });
    expect(await json<JobFile>(photo)).toMatchObject({ volume_cm3: null, size_mm: null });

    const bad = await call('/api/jobs/2/files?kind=model&name=c.stl&volume_cm3=-1', {
      method: 'PUT',
      cookie: lea,
      raw: { data: SAMPLE.stl, type: 'application/octet-stream' },
    });
    expect(bad.status).toBe(400);
  });

  it('Fotos werden inline ausgeliefert, PDFs als Download', async () => {
    const lea = await loginAs('lea');
    const photo = await json<JobFile>(await upload(5, lea, 'image', 'foto.webp', SAMPLE.webp, 'image/webp'));
    expect(photo.content_type).toBe('image/webp');
    const jpg = await upload(5, lea, 'image', 'foto.jpg', SAMPLE.jpg, 'image/jpeg');
    expect(jpg.status).toBe(201);
    const pdf = await json<JobFile>(
      await upload(5, lea, 'document', 'Lebenslauf.pdf', SAMPLE.pdf, 'application/pdf'),
    );
    expect(pdf.content_type).toBe('application/pdf');

    expect((await call(photo.url, { cookie: lea })).headers.get('Content-Disposition')).toMatch(/^inline;/);
    expect((await call(pdf.url, { cookie: lea })).headers.get('Content-Disposition')).toMatch(/^attachment;/);
  });

  it('prüft Endung, Dateikopf und Größe', async () => {
    const lea = await loginAs('lea');
    const wrongExt = await upload(2, lea, 'model', 'teil.exe', SAMPLE.stl);
    expect(wrongExt.status).toBe(415);
    expect((await json<ErrorResponse>(wrongExt)).error.message).toContain('.stl');

    expect((await upload(2, lea, 'image', 'foto.webp', SAMPLE.jpg, 'image/webp')).status).toBe(400);
    expect((await upload(2, lea, 'document', 'x.pdf', SAMPLE.stl, 'application/pdf')).status).toBe(400);
    expect((await upload(2, lea, 'model', 'leer.stl', new Uint8Array())).status).toBe(400);

    const big = new Uint8Array(1024 * 1024 + 1);
    big.set(SAMPLE.jpg);
    expect((await upload(2, lea, 'image', 'gross.jpg', big, 'image/jpeg')).status).toBe(413);

    expect(
      (await call('/api/jobs/2/files?kind=video&name=a.mp4', { method: 'PUT', cookie: lea })).status,
    ).toBe(400);
  });

  it('bereinigt den Dateinamen', async () => {
    const lea = await loginAs('lea');
    const file = await json<JobFile>(await upload(2, lea, 'model', '..\\..\\böse"<datei>.stl', SAMPLE.stl));
    expect(file.filename).toBe('bösedatei.stl');
    const download = await call(file.url, { cookie: lea });
    expect(download.headers.get('Content-Disposition')).toBe(
      `attachment; filename="b_sedatei.stl"; filename*=UTF-8''b%C3%B6sedatei.stl`,
    );
  });

  it('Rechte: fremde Aufträge 404, nicht mehr wartende 403, Admin darf alles', async () => {
    const max = await loginAs('max');
    expect((await upload(2, max, 'model', 'a.stl', SAMPLE.stl)).status).toBe(404);
    expect((await upload(1, max, 'model', 'a.stl', SAMPLE.stl)).status).toBe(403);

    const admin = await loginAs('admin');
    const file = await json<JobFile>(await upload(1, admin, 'model', 'a.stl', SAMPLE.stl));
    expect((await call(file.url, { cookie: max })).status).toBe(200);
    expect((await call(file.url, { cookie: await loginAs('lea') })).status).toBe(404);
    expect((await call(file.url, { cookie: admin })).status).toBe(200);
    expect((await call('/api/files/999/x.stl', { cookie: admin })).status).toBe(404);
    expect((await call('/api/files/abc/x.stl', { cookie: admin })).status).toBe(404);
  });
});

describe('Dateien entfernen', () => {
  it('DELETE …/files/:fileId entfernt Zeile und R2-Objekt', async () => {
    const lea = await loginAs('lea');
    const file = await json<JobFile>(await upload(2, lea, 'model', 'a.stl', SAMPLE.stl));
    const { r2_key } = (await env.DB.prepare('SELECT r2_key FROM job_files').first<{ r2_key: string }>()) ?? {
      r2_key: '',
    };
    expect((await call(`/api/jobs/3/files/${file.id}`, { method: 'DELETE', cookie: lea })).status).toBe(404);

    const res = await call(`/api/jobs/2/files/${file.id}`, { method: 'DELETE', cookie: lea });
    expect(res.status).toBe(200);
    expect((await json<Job>(res)).files).toEqual([]);
    expect(await env.FILES.head(r2_key)).toBeNull();
  });

  it('Auftrag löschen entfernt auch seine Dateien', async () => {
    const lea = await loginAs('lea');
    await upload(2, lea, 'model', 'a.stl', SAMPLE.stl);
    await upload(2, lea, 'image', 'b.webp', SAMPLE.webp, 'image/webp');
    const listed = await env.FILES.list({ prefix: 'jobs/2/' });
    expect(listed.objects).toHaveLength(2);
    expect((await call('/api/jobs/2', { method: 'DELETE', cookie: lea })).status).toBe(204);
    expect((await env.FILES.list({ prefix: 'jobs/2/' })).objects).toHaveLength(0);
  });
});
