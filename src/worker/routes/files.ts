// Dateien eines Auftrags: hochladen (roher Body), entfernen, ausliefern.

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
import {
  assertCanEdit,
  deleteFile,
  getJob,
  getVisibleFile,
  getVisibleJob,
  insertFile,
} from '../services/jobs';

const tags = ['Dateien'];
const app = createRouter();
const errorContent = { 'application/json': { schema: ErrorResponseSchema } };
const binary = z.string().meta({ format: 'binary' });

// Für die (deutsche) OpenAPI-Beschreibung.
const limits = FILE_KINDS.map((kind) => {
  const rule = FILE_RULES[kind];
  const extensions = rule.extensions.map((e) => `.${e}`).join(', ');
  return `${API_MESSAGES.de.fileKind[kind]}: ${extensions} bis ${formatBytes(rule.maxBytes, 'de')}`;
}).join('; ');

app.openapi(
  createRoute({
    method: 'put',
    path: '/api/jobs/{id}/files',
    tags,
    summary: 'Datei hochladen',
    description:
      `Body: die Datei selbst, mit \`Content-Length\`. Art und Name per Query (\`?kind=model&name=halter.stl\`). ` +
      `${limits}. Höchstens ${MAX_FILES_PER_JOB} Dateien je Auftrag. Fotos komprimiert die App vorher auf ` +
      'WebP/JPEG. Bei Modellen kann die App Volumen und Maße mitschicken (Filament-Schätzung). Besitzer nur, ' +
      'solange der Auftrag wartet.',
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
      201: jsonContent(JobFileSchema, 'Gespeicherte Datei'),
      400: errorResponses[400],
      403: { description: 'Auftrag wartet nicht mehr (`forbidden`)', content: errorContent },
      404: errorResponses[404],
      411: { description: 'Content-Length fehlt', content: errorContent },
      413: { description: 'Datei zu groß', content: errorContent },
      415: { description: 'Endung passt nicht zur Art', content: errorContent },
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
    summary: 'Datei entfernen',
    request: { params: FileParamsSchema },
    responses: {
      200: jsonContent(JobSchema, 'Auftrag ohne die Datei'),
      403: { description: 'Auftrag wartet nicht mehr (`forbidden`)', content: errorContent },
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const user = c.get('user');
    const { id, fileId } = c.req.valid('param');
    assertCanEdit(user, await getVisibleJob(c.env.DB, user, id));
    const key = await deleteFile(c.env.DB, id, fileId);
    await deleteObjects(c.env.FILES, [key]);
    return c.json(await getJob(c.env.DB, user.id, id), 200);
  },
);

// Ausliefern: Rohdaten aus R2, in OpenAPI nur beschrieben. Der Name in der URL dient der Lesbarkeit.
app.openAPIRegistry.registerPath({
  method: 'get',
  path: '/api/files/{fileId}/{name}',
  tags,
  summary: 'Datei herunterladen',
  description:
    'Eigene Dateien; Admins alle. Fotos `inline`, alles andere als Download (`attachment`). Gelöschte Dateien ' +
    '(Aufbewahrungsfrist abgelaufen) → 404. ' +
    '`Cache-Control: private, max-age=31536000, immutable`.',
  request: {
    params: z.object({
      fileId: z.coerce.number().int().positive().meta({ example: 3 }),
      name: z.string().meta({ example: 'halterung.stl' }),
    }),
  },
  responses: {
    200: { description: 'Die Datei', content: { 'application/octet-stream': { schema: binary } } },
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
