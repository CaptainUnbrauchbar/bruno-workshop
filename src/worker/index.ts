// Worker-Einstieg: Hono-API unter /api/*. Alles andere liefert Workers Static Assets (SPA) aus.
// `scheduled` läuft täglich per Cron-Trigger (wrangler.jsonc): Dateien nach Ablauf der Frist löschen, sonntags Backup.

import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ErrorCode, ErrorResponse } from '../shared/schemas';
import type { Bindings } from './env';
import { requireAdmin, requireAuth, requireSession } from './lib/auth';
import { AppError } from './lib/errors';
import { createRouter } from './lib/openapi';
import admin from './routes/admin';
import auth from './routes/auth';
import filaments from './routes/filaments';
import files from './routes/files';
import jobs from './routes/jobs';
import push from './routes/push';
import tokens from './routes/tokens';
import { runScheduled } from './services/maintenance';

const app = createRouter();

// Vor allen Routen registrieren: Hono führt Middleware in Registrierungsreihenfolge aus.
app.use('/api/*', requireAuth);
app.use('/api/admin/*', requireAdmin);
app.use('/api/tokens', requireSession);
app.use('/api/tokens/*', requireSession);
app.use('/api/auth/pin', requireSession);

app.route('/', auth);
app.route('/', jobs);
app.route('/', files);
app.route('/', filaments);
app.route('/', push);
app.route('/', tokens);
app.route('/', admin);

app.doc31('/api/openapi.json', {
  openapi: '3.1.0',
  info: {
    title: 'Druckwarteschlange API',
    version: '1.0.0',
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
  c.json(errorJson('not_found', `Unbekannter API-Pfad: ${c.req.method} ${c.req.path}`), 404),
);

app.onError((err, c) => {
  if (err instanceof AppError) {
    return c.json(err.toBody(), err.status);
  }
  if (err instanceof HTTPException) {
    // Fehler aus Hono selbst (z. B. Validator): auf das einheitliche Format und deutsche Texte abbilden.
    const status = err.status as ContentfulStatusCode;
    if (status === 400) {
      return c.json(errorJson('validation_error', 'Der Request-Body ist kein gültiges JSON.'), 400);
    }
    if (status === 415) {
      return c.json(
        errorJson('validation_error', 'Nicht unterstützter Content-Type. Erwartet wird application/json.'),
        415,
      );
    }
    if (status === 403) {
      // Hono-CSRF-Schutz: schreibende Anfrage mit Cookie von fremder Herkunft.
      return c.json(errorJson('forbidden', 'Anfrage von fremder Herkunft abgelehnt (CSRF-Schutz).'), 403);
    }
    const code = HTTP_ERROR_CODES[status] ?? 'internal';
    return c.json(errorJson(code, err.message || 'Fehler bei der Anfrage.'), status);
  }
  console.error('Unerwarteter Fehler', err);
  return c.json(errorJson('internal', 'Interner Fehler. Details stehen im Worker-Log.'), 500);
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
