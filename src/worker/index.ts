// Worker-Einstieg: Hono-API unter /api/*. Alles andere liefert Workers Static Assets (SPA) aus.
// `scheduled` läuft per Cron-Trigger (wrangler.jsonc) und legt das wöchentliche Backup an.

import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ErrorCode, ErrorResponse } from '../shared/schemas';
import type { Bindings } from './env';
import { requireAuth, requireSession } from './lib/auth';
import { AppError } from './lib/errors';
import { requestMessages } from './lib/i18n';
import { createRouter } from './lib/openapi';
import auth from './routes/auth';
import backups from './routes/backups';
import categories from './routes/categories';
import exportRoutes from './routes/export';
import images from './routes/images';
import items from './routes/items';
import locations from './routes/locations';
import tokens from './routes/tokens';
import { createBackup } from './services/backups';

const app = createRouter();

// Vor allen Routen registrieren: Hono führt Middleware in Registrierungsreihenfolge aus.
app.use('/api/*', requireAuth);
// Nicht per API-Token: Tokens verwalten, Passwort und Sprache des Kontos ändern.
app.use('/api/tokens', requireSession);
app.use('/api/tokens/*', requireSession);
app.use('/api/auth/password', requireSession);
app.on('PATCH', '/api/auth/me', requireSession);

app.route('/', auth);
app.route('/', items);
app.route('/', images);
app.route('/', locations);
app.route('/', categories);
app.route('/', exportRoutes);
app.route('/', backups);
app.route('/', tokens);

app.doc31('/api/openapi.json', {
  openapi: '3.1.0',
  info: {
    title: 'Werkstatt-Inventar API',
    version: '1.0.0',
    description:
      'Inventar für Werkstatt-Kleinteile und 3D-Druck-Filamente. JSON in snake_case, Fehler als ' +
      '`{ "error": { "code", "message" } }`. Anmeldung per Session-Cookie (`POST /api/auth/login`) oder ' +
      '`Authorization: Bearer inv_…` (API-Token, in der App unter Mehr › Für Skripte und KI-Agenten angelegt). ' +
      'Anleitung für KI-Agenten: docs/AGENT.md, Beispiele mit curl: docs/API.md.',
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

app.notFound((c) => {
  const m = requestMessages(c.req.header('Accept-Language'));
  return c.json(errorJson('not_found', m.unknownPath(c.req.method, c.req.path)), 404);
});

app.onError((err, c) => {
  const m = requestMessages(c.req.header('Accept-Language'));
  if (err instanceof AppError) {
    return c.json(err.toBody(m), err.status);
  }
  if (err instanceof HTTPException) {
    // Fehler aus Hono selbst (z. B. Validator): auf das einheitliche Format und übersetzte Texte abbilden.
    const status = err.status as ContentfulStatusCode;
    if (status === 400) return c.json(errorJson('validation_error', m.invalidJson), 400);
    if (status === 415) return c.json(errorJson('validation_error', m.unsupportedContentType), 415);
    // Hono-CSRF-Schutz: schreibende Anfrage mit Cookie von fremder Herkunft.
    if (status === 403) return c.json(errorJson('forbidden', m.csrf), 403);
    const code = HTTP_ERROR_CODES[status] ?? 'internal';
    return c.json(errorJson(code, err.message || m.requestFailed), status);
  }
  console.error('Unerwarteter Fehler', err);
  return c.json(errorJson('internal', m.internal), 500);
});

export default {
  fetch: app.fetch,
  async scheduled(controller, env) {
    const { backup, deleted } = await createBackup(env.DB, env.IMAGES, new Date(controller.scheduledTime));
    console.log(`Backup ${backup.name} gespeichert (${backup.size} Bytes), ${deleted.length} alte gelöscht`);
  },
} satisfies ExportedHandler<Bindings>;
