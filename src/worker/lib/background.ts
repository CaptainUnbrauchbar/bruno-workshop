// Arbeit nach der Antwort erledigen (z. B. Push-Benachrichtigungen), ohne den Request aufzuhalten.

import type { Context } from 'hono';
import type { AppEnv } from '../env';
import type { PushContext } from '../services/push';

export function inBackground(c: Context<AppEnv>, task: Promise<unknown>): void {
  const guarded = task.catch((err: unknown) => console.error('Hintergrundaufgabe fehlgeschlagen', err));
  try {
    c.executionCtx.waitUntil(guarded);
  } catch {
    // Ohne ExecutionContext (z. B. in manchen Tests) läuft die Aufgabe einfach weiter.
  }
}

export function pushContext(c: Context<AppEnv>): PushContext {
  return { db: c.env.DB, origin: new URL(c.req.url).origin };
}
