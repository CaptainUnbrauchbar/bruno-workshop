// The model files of a request, for the bridge to slice (AP-60): GET /api/bridge/requests/{request_id}/files and
// /files/{file_id}. The bridge fetches a copy; the app keeps the files. No Hono import.

import type { BridgeRequestFile } from '../../../shared/bridgeChannel';
import { notFound } from '../../lib/errors';

/** A request the bridge may ask about: one that exists and is for the 3D printer (as the progress route decides). */
const REQUEST_SQL = `SELECT id FROM jobs WHERE id = ? AND printer = '3d'`;

/**
 * The request's model files that are not deleted, oldest first. 404 for a request that does not exist or is not a
 * 3D request; a request without models has an empty list.
 */
export async function listModelFiles(db: D1Database, requestId: number): Promise<BridgeRequestFile[]> {
  // One round trip; the first statement only says whether the request is there.
  const [request, files] = await db.batch<BridgeRequestFile>([
    db.prepare(REQUEST_SQL).bind(requestId),
    db
      .prepare(
        `SELECT f.id, f.kind, f.filename, f.content_type, f.size, f.created_at
         FROM job_files f JOIN jobs j ON j.id = f.job_id
         WHERE f.job_id = ? AND j.printer = '3d' AND f.kind = 'model' AND f.deleted_at IS NULL
         ORDER BY f.id`,
      )
      .bind(requestId),
  ]);
  if (!request?.results.length) throw notFound((m) => m.errors.jobNotFound(requestId));
  return files?.results ?? [];
}

export interface ModelFileObject {
  r2_key: string;
  filename: string;
  content_type: string;
  size: number;
}

/**
 * One model file of the request, to serve. The pair has to match: a file of another request is not found, as is a
 * deleted one and one that is no model. 404 for a request that does not exist or is not a 3D request.
 */
export async function findModelFile(
  db: D1Database,
  requestId: number,
  fileId: number,
): Promise<ModelFileObject> {
  const row = await db
    .prepare(
      `SELECT f.r2_key, f.filename, f.content_type, f.size, f.kind, f.deleted_at
       FROM jobs j LEFT JOIN job_files f ON f.job_id = j.id AND f.id = ?
       WHERE j.id = ? AND j.printer = '3d'`,
    )
    .bind(fileId, requestId)
    .first<{
      r2_key: string | null;
      filename: string;
      content_type: string;
      size: number;
      kind: string | null;
      deleted_at: string | null;
    }>();
  if (!row) throw notFound((m) => m.errors.jobNotFound(requestId));
  if (row.r2_key === null || row.kind !== 'model') throw notFound((m) => m.errors.fileNotFound);
  if (row.deleted_at !== null) throw notFound((m) => m.errors.fileDeleted);
  return { r2_key: row.r2_key, filename: row.filename, content_type: row.content_type, size: row.size };
}
