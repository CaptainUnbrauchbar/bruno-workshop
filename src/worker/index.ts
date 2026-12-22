// Worker entry: Hono API under /api/* and the build files under /assets/* (a missing one answers 404, never the SPA
// fallback: lib/assets.ts). Workers Static Assets (SPA) serve everything else without the Worker.
// `scheduled` runs daily by cron trigger (wrangler.jsonc): delete files after the retention period, backup on Sundays.

import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import zodDe from 'zod/v4/locales/de.js';
// Only `version` is bundled (named JSON export), not the rest of package.json.
import { version } from '../../package.json';
import { BRIDGE_LIMITS } from '../shared/bridgeRules';
import { appNamesFor } from '../shared/i18n/appNames';
import { DEFAULT_LANGUAGE, INSTANCE } from '../shared/i18n/instance';
import type { ErrorCode, ErrorResponse } from '../shared/schemas';
import { USER_SLICING_LIMITS } from '../shared/userSlicing';
import type { Bindings } from './env';
import {
  requireAdmin,
  requireAuth,
  requireBridge,
  requireInventoryRead,
  requireSession,
  requireTokenPermission,
} from './lib/auth';
import { serveAsset } from './lib/assets';
import { bridgeInventoryScope } from './lib/bridgeScope';
import { AppError, payloadTooLarge } from './lib/errors';
import { requestMessages } from './lib/language';
import { createRouter } from './lib/openapi';
import admin from './routes/admin';
import auth from './routes/auth';
import bridge from './routes/bridge';
import camera from './routes/camera';
import slicing from './routes/slicing';
import filaments from './routes/filaments';
import files from './routes/files';
import inventory from './routes/inventory';
import jobs from './routes/jobs';
import push from './routes/push';
import tokens from './routes/tokens';
import { runScheduled } from './services/maintenance';

// The Durable Object of the camera for viewers (wrangler.jsonc).
export { BridgeHub } from './services/bridgeHub';

// zod's built-in messages in the default language of the instance (zod itself is English). zodToAppError translates
// the schemas' own messages per request.
if (DEFAULT_LANGUAGE === 'de') z.config(zodDe());

const app = createRouter();

// Register before all routes: Hono runs middleware in the order of registration.
app.use('/api/*', requireAuth);
app.use('/api/admin/*', requireAdmin);
app.use('/api/inventory/*', requireInventoryRead);
// With a bridge token the inventory is the filament spools and their tag fields, nothing else of an item.
app.use('/api/admin/inventory/items', bridgeInventoryScope);
app.use('/api/admin/inventory/items/*', bridgeInventoryScope);
// The intake for the printer bridge: its own token (or an admin's), and small bodies only – except the layer preview
// of a slicing, which has a limit of its own.
const bridgeBodyLimit = bodyLimit({
  maxSize: BRIDGE_LIMITS.body_bytes,
  onError: () => {
    throw payloadTooLarge((m) => m.errors.bridgeBodyTooLarge(BRIDGE_LIMITS.body_bytes));
  },
});
const bridgePreviewLimit = bodyLimit({
  maxSize: USER_SLICING_LIMITS.preview_bytes,
  onError: () => {
    throw payloadTooLarge((m) => m.errors.slicingPreviewTooLarge);
  },
});
const BRIDGE_PREVIEW_PATH = /^\/api\/bridge\/slicings\/[^/]+\/preview$/;
app.use('/api/bridge/*', requireBridge, (c, next) =>
  c.req.method === 'PUT' && BRIDGE_PREVIEW_PATH.test(c.req.path)
    ? bridgePreviewLimit(c, next)
    : bridgeBodyLimit(c, next),
);
app.use('/api/tokens', requireSession, requireTokenPermission);
app.use('/api/tokens/*', requireSession, requireTokenPermission);
app.use('/api/auth/pin', requireSession);
// The camera for viewers: signed in to the app only, never with an API token (routes/camera.ts).
app.use('/api/camera/*', requireSession);
// Slicing for users: signed in to the app only (routes/slicing.ts).
app.use('/api/slicing/*', requireSession);
// Reading the status works without sign-in; changing it (language) only with a session.
app.use('/api/auth/me', async (c, next) => (c.req.method === 'GET' ? next() : requireSession(c, next)));

app.route('/', auth);
app.route('/', jobs);
app.route('/', files);
app.route('/', filaments);
app.route('/', push);
app.route('/', tokens);
app.route('/', admin);
// Every inventory route that changes something is under /api/admin/inventory/ and so behind `requireAdmin` above;
// reading for people with an inventory permission is under /api/inventory/ (`requireInventoryRead`).
app.route('/', inventory);
app.route('/', bridge);
app.route('/', camera);
app.route('/', slicing);

// Public: `requireAuth` above covers /api/* only. Hono answers HEAD through the GET route (without the body).
app.get('/assets/*', (c) => serveAsset(c.env.ASSETS, c.req.raw));

app.doc31('/api/openapi.json', {
  openapi: '3.1.0',
  info: {
    // The name of the instance (app.config.ts), as in the page title; never written into the code.
    title: `${appNamesFor(INSTANCE, DEFAULT_LANGUAGE).appName} API`,
    version,
    description:
      'Print jobs for 3D and paper printers. JSON in snake_case, errors as `{ "error": { "code", "message" } }`. ' +
      'Sign-in by session cookie (`POST /api/auth/login` with name and PIN) or, for scripts and agents, with a ' +
      'personal API token (`Authorization: Bearer pq_…`, created in the app under “More”). The printer bridge ' +
      'reports to `/api/bridge/*` with a token of its own. Examples: docs/API.md.',
  },
});

function errorJson(code: ErrorCode, message: string): ErrorResponse {
  return { error: { code, message } };
}

const HTTP_ERROR_CODES: Partial<Record<number, ErrorCode>> = {
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  429: 'rate_limited',
};

app.notFound((c) =>
  c.json(errorJson('not_found', requestMessages(c).errors.unknownPath(c.req.method, c.req.path)), 404),
);

app.onError((err, c) => {
  const m = requestMessages(c);
  if (err instanceof AppError) {
    return c.json(err.toBody(m), err.status);
  }
  if (err instanceof HTTPException) {
    // Errors from Hono itself (e.g. the validator): map them to the uniform format and the language of the request.
    const status = err.status as ContentfulStatusCode;
    if (status === 400) return c.json(errorJson('validation_error', m.errors.invalidJson), 400);
    if (status === 415) return c.json(errorJson('validation_error', m.errors.unsupportedContentType), 415);
    // Hono's CSRF protection: a writing request with a cookie from a foreign origin.
    if (status === 403) return c.json(errorJson('forbidden', m.errors.csrf), 403);
    const code = HTTP_ERROR_CODES[status] ?? 'internal';
    return c.json(errorJson(code, err.message || m.errors.requestFailed), status);
  }
  console.error('Unexpected error', err);
  return c.json(errorJson('internal', m.errors.internal), 500);
});

export default {
  fetch: app.fetch,
  async scheduled(controller, env) {
    const { purged, backup } = await runScheduled(env.DB, env.FILES, new Date(controller.scheduledTime));
    console.log(
      `Maintenance: ${purged.files} file(s) deleted (${purged.bytes} bytes)` +
        (backup ? `, backup ${backup.name} (${backup.size} bytes)` : ''),
    );
  },
} satisfies ExportedHandler<Bindings>;
