// Files of a job: upload (raw body), remove, serve.

import { createRoute, z } from '@hono/zod-openapi';
import { formatBytes } from '../../shared/format';
import { API_MESSAGES } from '../../shared/i18n/api';
import {
  CONTENT_TYPES,
  FILE_KINDS,
  FILE_RULES,
  MAX_FILES_PER_JOB,
  fileExtension,
  sanitizeFilename,
} from '../../shared/jobs';
import { ErrorResponseSchema, JobFileSchema, JobSchema, UploadQuerySchema } from '../../shared/schemas';
import {
  lengthRequired,
  notFound,
  payloadTooLarge,
  unsupportedMediaType,
  validationError,
} from '../lib/errors';
import { IdParamSchema, createRouter, errorResponses, jsonContent } from '../lib/openapi';
import { contentDisposition, deleteObjects, storeUpload } from '../services/files';
import { discardRequest } from './slicing';
import {
  assertCanEdit,
  deleteFile,
  forViewer,
  getJob,
  getVisibleFile,
  getVisibleJob,
  insertFile,
} from '../services/jobs';

const tags = ['Files'];
const app = createRouter();
const errorContent = { 'application/json': { schema: ErrorResponseSchema } };
const binary = z.string().meta({ format: 'binary' });

// For the OpenAPI description, which is English.
const limits = FILE_KINDS.map((kind) => {
  const rule = FILE_RULES[kind];
  const extensions = rule.extensions.map((e) => `.${e}`).join(', ');
  return `${API_MESSAGES.en.fileKind[kind]}: ${extensions} up to ${formatBytes(rule.maxBytes, 'en')}`;
}).join('; ');

app.openapi(
  createRoute({
    method: 'put',
    path: '/api/jobs/{id}/files',
    tags,
    summary: 'Upload a file',
    description:
      `Body: the file itself, with \`Content-Length\`. Kind and name in the query (\`?kind=model&name=bracket.stl\`). ` +
      `${limits}. At most ${MAX_FILES_PER_JOB} files per job. The app compresses photos to WebP/JPEG ` +
      'beforehand. For models the app can send volume and dimensions along (filament estimate). Owners only ' +
      'while the job is waiting.',
    request: {
      params: IdParamSchema,
      query: UploadQuerySchema,
      body: {
        required: true,
        content: {
          'application/octet-stream': { schema: binary },
          'image/webp': { schema: binary },
          'image/jpeg': { schema: binary },
          'application/pdf': { schema: binary },
        },
      },
    },
    responses: {
      201: jsonContent(JobFileSchema, 'Stored file'),
      400: errorResponses[400],
      403: { description: 'The job is no longer waiting (`forbidden`)', content: errorContent },
      404: errorResponses[404],
      411: { description: 'Content-Length missing', content: errorContent },
      413: { description: 'File too large', content: errorContent },
      415: { description: 'The extension does not match the kind', content: errorContent },
    },
  }),
  async (c) => {
    const user = c.get('user');
    const { id } = c.req.valid('param');
    const { kind, name, volume_cm3, size_x, size_y, size_z } = c.req.valid('query');
    const job = await getVisibleJob(c.env.DB, user, id);
    assertCanEdit(user, job);
    if (job.files.filter((f) => !f.deleted_at).length >= MAX_FILES_PER_JOB) {
      throw validationError((m) => m.errors.tooManyFiles);
    }

    const filename = sanitizeFilename(name);
    const ext = fileExtension(filename);
    const rule = FILE_RULES[kind];
    if (!rule.extensions.includes(ext)) {
      throw unsupportedMediaType((m) =>
        m.errors.fileTypeNotAllowed(m.fileKind[kind], rule.extensions.map((e) => `.${e}`).join(', ')),
      );
    }
    const lengthHeader = c.req.header('Content-Length');
    const length = Number(lengthHeader);
    if (!lengthHeader || !Number.isInteger(length) || length < 0) {
      throw lengthRequired((m) => m.errors.contentLengthMissing);
    }
    if (length > rule.maxBytes) throw payloadTooLarge((m) => m.errors.fileTooLarge(rule.maxBytes));
    if (length === 0) throw validationError((m) => m.errors.fileEmpty);

    const key = `jobs/${id}/${crypto.randomUUID()}.${ext}`;
    const contentType = CONTENT_TYPES[ext] ?? 'application/octet-stream';
    const object = await storeUpload(c.env.FILES, key, {
      kind,
      ext,
      contentType,
      body: c.req.raw.body,
      bytes: () => c.req.arrayBuffer(),
    });
    try {
      const file = await insertFile(c.env.DB, {
        jobId: id,
        kind,
        key,
        filename,
        contentType,
        size: object.size,
        ...(kind === 'model'
          ? {
              volumeCm3: volume_cm3 ?? null,
              sizeMm:
                size_x !== undefined && size_y !== undefined && size_z !== undefined
                  ? ([size_x, size_y, size_z] as const)
                  : null,
            }
          : {}),
      });
      return c.json(file, 201);
    } catch (err) {
      await deleteObjects(c.env.FILES, [key]);
      throw err;
    }
  },
);

const FileParamsSchema = z.object({
  id: z.coerce.number().int().positive().meta({ example: 7 }),
  fileId: z.coerce.number().int().positive().meta({ example: 3 }),
});

app.openapi(
  createRoute({
    method: 'delete',
    path: '/api/jobs/{id}/files/{fileId}',
    tags,
    summary: 'Remove a file',
    request: { params: FileParamsSchema },
    responses: {
      200: jsonContent(JobSchema, 'The job without the file'),
      403: { description: 'The job is no longer waiting (`forbidden`)', content: errorContent },
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const user = c.get('user');
    const { id, fileId } = c.req.valid('param');
    assertCanEdit(user, await getVisibleJob(c.env.DB, user, id));
    const key = await deleteFile(c.env.DB, id, fileId);
    await deleteObjects(c.env.FILES, [key]);
    // Slicing for users: a result of the file is no longer wanted.
    await discardRequest(c, id, fileId);
    return c.json(forViewer(user, await getJob(c.env.DB, user.id, id)), 200);
  },
);

// Serving: raw data from R2, only described in OpenAPI. The name in the URL is for readability.
app.openAPIRegistry.registerPath({
  method: 'get',
  path: '/api/files/{fileId}/{name}',
  tags,
  summary: 'Download a file',
  description:
    'Own files; admins all of them. Photos `inline`, everything else as a download (`attachment`). Deleted ' +
    'files (retention period expired) → 404. ' +
    '`Cache-Control: private, max-age=31536000, immutable`.',
  request: {
    params: z.object({
      fileId: z.coerce.number().int().positive().meta({ example: 3 }),
      name: z.string().meta({ example: 'bracket.stl' }),
    }),
  },
  responses: {
    200: { description: 'The file', content: { 'application/octet-stream': { schema: binary } } },
    404: errorResponses[404],
  },
});

app.get('/api/files/:fileId/:name', async (c) => {
  const fileId = Number(c.req.param('fileId'));
  if (!Number.isInteger(fileId) || fileId <= 0) throw notFound((m) => m.errors.fileNotFound);
  const file = await getVisibleFile(c.env.DB, c.get('user'), fileId);
  const object = await c.env.FILES.get(file.r2_key);
  if (!object) throw notFound((m) => m.errors.fileNotFound);
  const headers = new Headers({
    'Content-Type': file.content_type,
    'Content-Length': String(object.size),
    'Content-Disposition': contentDisposition(file.kind === 'image' ? 'inline' : 'attachment', file.filename),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, max-age=31536000, immutable',
    ETag: object.httpEtag,
  });
  return new Response(object.body, { headers });
});

export default app;
