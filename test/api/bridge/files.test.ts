// GET /api/bridge/requests/{id}/files and /files/{file_id}: the model files of a request, which the bridge fetches
// to slice them (AP-60). Read only, streamed from R2, never a redirect; the pair of request and file must match.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { BridgeRequestFiles } from '../../../src/shared/bridgeChannel';
import type { ErrorResponse, JobFile } from '../../../src/shared/schemas';
import { SAMPLE, upload } from '../helpers';
import { asBridge, bridgeToken, call, createToken, json, loginAs } from './helpers';

// Seed: request #2 belongs to Lea and waits, #3 to Max; #5 is Lea's paper request.
const REQUEST = 2;

const filesOf = (token: string, requestId: number) =>
  asBridge(token, `/api/bridge/requests/${requestId}/files`, {
    headers: { 'X-Bridge-Time': '2026-12-18T14:03:00Z', 'User-Agent': 'bruno-bridge/0.7.0' },
  });
const fileOf = (token: string, requestId: number, fileId: number | string) =>
  asBridge(token, `/api/bridge/requests/${requestId}/files/${fileId}`, {
    headers: { 'X-Bridge-Time': '2026-12-18T14:03:00Z', 'User-Agent': 'bruno-bridge/0.7.0' },
  });

/** A file as its owner uploads it. */
async function uploaded(
  requestId: number,
  owner: 'lea' | 'max',
  kind: 'model' | 'image' | 'document',
  name: string,
  data: Uint8Array,
  type?: string,
): Promise<JobFile> {
  const res = await upload(requestId, await loginAs(owner), kind, name, data, type);
  expect(res.status, `upload ${name}`).toBe(201);
  return json<JobFile>(res);
}

/** A model of some size, with bytes that differ along the file. */
function model(bytes: number): Uint8Array {
  const data = new Uint8Array(bytes);
  for (let i = 0; i < bytes; i += 1) data[i] = (i * 31 + 7) % 256;
  return data;
}

async function expectNotFound(res: Response, what: string) {
  expect(res.status, what).toBe(404);
  expect(res.headers.get('Location'), what).toBeNull();
  expect((await json<ErrorResponse>(res)).error.code, what).toBe('not_found');
}

const r2Key = async (fileId: number) =>
  (await env.DB.prepare('SELECT r2_key FROM job_files WHERE id = ?').bind(fileId).first<{ r2_key: string }>())
    ?.r2_key ?? '';

describe('the model files of a request', () => {
  it('lists the models that are not deleted, with id, name and size', async () => {
    const token = await bridgeToken();
    const big = model(184_684);
    const first = await uploaded(REQUEST, 'lea', 'model', 'Rollo Clip.STL', SAMPLE.stl);
    const second = await uploaded(REQUEST, 'lea', 'model', 'bracket.3mf', big);
    // Neither a photo nor a deleted model is listed, and nothing of another request.
    await uploaded(REQUEST, 'lea', 'image', 'old clip.webp', SAMPLE.webp, 'image/webp');
    const deleted = await uploaded(REQUEST, 'lea', 'model', 'gone.stl', SAMPLE.stl);
    await env.DB.prepare("UPDATE job_files SET deleted_at = '2026-12-19T03:30:00Z' WHERE id = ?")
      .bind(deleted.id)
      .run();
    await uploaded(3, 'max', 'model', 'holder.stl', SAMPLE.stl);

    const res = await filesOf(token, REQUEST);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toMatch(/^application\/json/);
    expect(await json<BridgeRequestFiles>(res)).toEqual({
      files: [
        {
          id: first.id,
          kind: 'model',
          filename: 'Rollo Clip.STL',
          content_type: 'model/stl',
          size: SAMPLE.stl.byteLength,
          created_at: first.created_at,
        },
        {
          id: second.id,
          kind: 'model',
          filename: 'bracket.3mf',
          content_type: 'model/3mf',
          size: 184_684,
          created_at: second.created_at,
        },
      ],
    });
  });

  it('a request without models has an empty list', async () => {
    const token = await bridgeToken();
    await uploaded(REQUEST, 'lea', 'image', 'old clip.webp', SAMPLE.webp, 'image/webp');
    const res = await filesOf(token, REQUEST);
    expect(res.status).toBe(200);
    expect(await json<BridgeRequestFiles>(res)).toEqual({ files: [] });
  });

  it('a request that does not exist, or a paper request: 404', async () => {
    const token = await bridgeToken();
    await expectNotFound(await filesOf(token, 999), 'no such request');
    await expectNotFound(await filesOf(token, 5), 'a paper request');
  });

  it('an id that is no positive integer is refused as the progress route refuses it (400)', async () => {
    const token = await bridgeToken();
    for (const id of ['0', '-1', 'abc', '1.5']) {
      const res = await asBridge(token, `/api/bridge/requests/${id}/files`);
      expect(res.status, id).toBe(400);
      expect((await json<ErrorResponse>(res)).error.code, id).toBe('validation_error');
    }
  });
});

describe('the bytes of a model file', () => {
  it('streams the file with its stored size, no redirect, no cache and no encoding', async () => {
    const token = await bridgeToken();
    const data = model(184_684);
    const file = await uploaded(REQUEST, 'lea', 'model', 'bracket.stl', data);

    const res = await fileOf(token, REQUEST, file.id);
    expect(res.status).toBe(200);
    expect(res.redirected).toBe(false);
    expect(res.headers.get('Location')).toBeNull();
    expect(res.headers.get('Content-Length')).toBe(String(file.size));
    expect(file.size).toBe(184_684);
    expect(res.headers.get('Content-Type')).toBe('model/stl');
    expect(res.headers.get('Content-Encoding')).toBeNull();
    expect(res.headers.get('Cache-Control')).toBe('private, no-store, no-transform');
    expect(res.headers.get('ETag')).toBeNull();
    expect(res.headers.get('Content-Disposition')).toBe(
      `attachment; filename="bracket.stl"; filename*=UTF-8''bracket.stl`,
    );
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(data);

    // A HEAD says the same without the body.
    const head = await asBridge(token, `/api/bridge/requests/${REQUEST}/files/${file.id}`, {
      method: 'HEAD',
    });
    expect(head.status).toBe(200);
    expect(head.headers.get('Content-Length')).toBe(String(file.size));
  });

  it('an admin’s own API token reaches it as well', async () => {
    const file = await uploaded(REQUEST, 'lea', 'model', 'clip.stl', SAMPLE.stl);
    const res = await fileOf(await createToken('admin', 'personal'), REQUEST, file.id);
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(SAMPLE.stl);
  });

  it('404 for a file of another request: the pair has to match', async () => {
    const token = await bridgeToken();
    const mine = await uploaded(REQUEST, 'lea', 'model', 'clip.stl', SAMPLE.stl);
    const other = await uploaded(3, 'max', 'model', 'holder.stl', SAMPLE.stl);
    await expectNotFound(await fileOf(token, REQUEST, other.id), 'a file of request #3 under #2');
    await expectNotFound(await fileOf(token, 3, mine.id), 'a file of request #2 under #3');
    await expectNotFound(await fileOf(token, 4, mine.id), 'a file of request #2 under #4, which has none');
    // Each under its own request works.
    expect((await fileOf(token, 3, other.id)).status).toBe(200);
  });

  it('404 for a deleted file, one that is no model, and one that does not exist', async () => {
    const token = await bridgeToken();
    const deleted = await uploaded(REQUEST, 'lea', 'model', 'gone.stl', SAMPLE.stl);
    await env.DB.prepare("UPDATE job_files SET deleted_at = '2026-12-19T03:30:00Z' WHERE id = ?")
      .bind(deleted.id)
      .run();
    // The object is still in R2: only the row decides.
    expect(await env.FILES.head(await r2Key(deleted.id))).not.toBeNull();
    await expectNotFound(await fileOf(token, REQUEST, deleted.id), 'a deleted model');

    const photo = await uploaded(REQUEST, 'lea', 'image', 'old clip.webp', SAMPLE.webp, 'image/webp');
    await expectNotFound(await fileOf(token, REQUEST, photo.id), 'a photo');
    const pdf = await uploaded(5, 'lea', 'document', 'cv.pdf', SAMPLE.pdf, 'application/pdf');
    await expectNotFound(await fileOf(token, 5, pdf.id), 'a document');

    await expectNotFound(await fileOf(token, REQUEST, 999_999), 'no such file');
  });

  it('404 for a request that does not exist, and for a paper request even with a model in it', async () => {
    const token = await bridgeToken();
    const file = await uploaded(REQUEST, 'lea', 'model', 'clip.stl', SAMPLE.stl);
    await expectNotFound(await fileOf(token, 999, file.id), 'no such request');

    // A model row on the paper request #5 (the app's own forms never make one): still not served.
    const key = 'jobs/5/00000000-0000-0000-0000-000000000005.stl';
    await env.FILES.put(key, SAMPLE.stl);
    const row = await env.DB.prepare(
      `INSERT INTO job_files (job_id, kind, r2_key, filename, content_type, size, created_at)
       VALUES (5, 'model', ?, 'paper.stl', 'model/stl', ?, '2026-12-18T14:03:00Z') RETURNING id`,
    )
      .bind(key, SAMPLE.stl.byteLength)
      .first<{ id: number }>();
    await expectNotFound(await fileOf(token, 5, row?.id ?? 0), 'a model of a paper request');
    await expectNotFound(await filesOf(token, 5), 'the list of a paper request');
  });

  it('404 when the object is missing from storage', async () => {
    const token = await bridgeToken();
    const file = await uploaded(REQUEST, 'lea', 'model', 'clip.stl', SAMPLE.stl);
    await env.FILES.delete(await r2Key(file.id));
    await expectNotFound(await fileOf(token, REQUEST, file.id), 'no object in R2');
  });

  it('ids that are no positive integers: 400, as on the progress route', async () => {
    const token = await bridgeToken();
    for (const path of ['2/files/0', '2/files/abc', '0/files/1', '2/files/-3']) {
      const res = await asBridge(token, `/api/bridge/requests/${path}`);
      expect(res.status, path).toBe(400);
      expect((await json<ErrorResponse>(res)).error.code, path).toBe('validation_error');
    }
  });
});

describe('who reaches the model files', () => {
  it('nobody without a token (401), and never a session alone (403)', async () => {
    const file = await uploaded(REQUEST, 'lea', 'model', 'clip.stl', SAMPLE.stl);
    const paths = [
      `/api/bridge/requests/${REQUEST}/files`,
      `/api/bridge/requests/${REQUEST}/files/${file.id}`,
    ];
    for (const path of paths) {
      const anonymous = await call(path, { origin: null });
      expect(anonymous.status, `${path} without a token`).toBe(401);
      expect((await json<ErrorResponse>(anonymous)).error.code).toBe('unauthorized');

      // Not even the admin's session, nor the owner's: the bridge's paths take tokens only.
      for (const user of ['admin', 'lea'] as const) {
        const signedIn = await call(path, { cookie: await loginAs(user) });
        expect(signedIn.status, `${path} with the session of ${user}`).toBe(403);
        expect((await json<ErrorResponse>(signedIn)).error.code).toBe('forbidden');
      }

      // A person's own token is no bridge token either, unless the person is an admin.
      const personal = await asBridge(await createToken('max', 'personal'), path);
      expect(personal.status, `${path} with Max's token`).toBe(403);
      await personal.body?.cancel();
    }
  });
});
