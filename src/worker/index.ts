// Worker-Einstieg: Hono-API unter /api/*. Alles andere liefert Workers Static Assets (SPA) aus.
// `scheduled` läuft täglich per Cron-Trigger (wrangler.jsonc): Dateien nach Ablauf der Frist löschen, sonntags Backup.

import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import zodDe from 'zod/v4/locales/de.js';
// Only `version` is bundled (named JSON export), not the rest of package.json.
import { version } from '../../package.json';
import { DEFAULT_LANGUAGE } from '../shared/i18n/instance';
import type { ErrorCode, ErrorResponse } from '../shared/schemas';
import type { Bindings } from './env';
import { requireAdmin, requireAuth, requireSession } from './lib/auth';
import { AppError } from './lib/errors';
import { requestMessages } from './lib/language';
import { createRouter } from './lib/openapi';
import admin from './routes/admin';
import auth from './routes/auth';
import filaments from './routes/filaments';
import files from './routes/files';
import inventory from './routes/inventory';
import jobs from './routes/jobs';
import push from './routes/push';
import tokens from './routes/tokens';
import { runScheduled } from './services/maintenance';

// Eingebaute Meldungen von zod in der Standardsprache der Instanz (zod selbst ist englisch). Eigene Meldungen der
// Schemas übersetzt zodToAppError je Anfrage.
if (DEFAULT_LANGUAGE === 'de') z.config(zodDe());

const app = createRouter();

// Vor allen Routen registrieren: Hono führt Middleware in Registrierungsreihenfolge aus.
app.use('/api/*', requireAuth);
app.use('/api/admin/*', requireAdmin);
app.use('/api/tokens', requireSession);
app.use('/api/tokens/*', requireSession);
app.use('/api/auth/pin', requireSession);
// Status lesen geht ohne Anmeldung; ändern (Sprache) nur mit Session.
app.use('/api/auth/me', async (c, next) => (c.req.method === 'GET' ? next() : requireSession(c, next)));

app.route('/', auth);
app.route('/', jobs);
app.route('/', files);
app.route('/', filaments);
app.route('/', push);
app.route('/', tokens);
app.route('/', admin);
// Every inventory route is under /api/admin/inventory/ and so behind `requireAdmin` above.
app.route('/', inventory);

app.doc31('/api/openapi.json', {
  openapi: '3.1.0',
  info: {
    title: 'Druckwarteschlange API',
    version,
    description:
      'Druckaufträge für 3D- und Papierdrucker. JSON in snake_case, Fehler als `{ "error": { "code", "message" } }`. ' +
      'Anmeldung per Session-Cookie (`POST /api/auth/login` mit Name und PIN) oder für Skripte und Agenten mit ' +
      'persönlichem API-Token (`Authorization: Bearer pq_…`, anlegen in der App unter „Mehr“). Beispiele: docs/API.md.',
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
    // Fehler aus Hono selbst (z. B. Validator): auf das einheitliche Format und die Sprache der Anfrage abbilden.
    const status = err.status as ContentfulStatusCode;
    if (status === 400) return c.json(errorJson('validation_error', m.errors.invalidJson), 400);
    if (status === 415) return c.json(errorJson('validation_error', m.errors.unsupportedContentType), 415);
    // Hono-CSRF-Schutz: schreibende Anfrage mit Cookie von fremder Herkunft.
    if (status === 403) return c.json(errorJson('forbidden', m.errors.csrf), 403);
    const code = HTTP_ERROR_CODES[status] ?? 'internal';
    return c.json(errorJson(code, err.message || m.errors.requestFailed), status);
  }
  console.error('Unerwarteter Fehler', err);
  return c.json(errorJson('internal', m.errors.internal), 500);
});

export default {
  fetch: app.fetch,
  async scheduled(controller, env) {
    const { purged, backup } = await runScheduled(env.DB, env.FILES, new Date(controller.scheduledTime));
    console.log(
      `Pflege: ${purged.files} Datei(en) gelöscht (${purged.bytes} Byte)` +
        (backup ? `, Backup ${backup.name} (${backup.size} Byte)` : ''),
    );
  },
} satisfies ExportedHandler<Bindings>;
