// Finish work after the response (e.g. push notifications) without holding up the request.

import type { Context } from 'hono';
import type { AppEnv } from '../env';
import type { PushContext } from '../services/push';

export function inBackground(c: Context<AppEnv>, task: Promise<unknown>): void {
  const guarded = task.catch((err: unknown) => console.error('Background task failed', err));
  try {
    c.executionCtx.waitUntil(guarded);
  } catch {
    // Without an ExecutionContext (e.g. in some tests) the task simply keeps running.
  }
}

export function pushContext(c: Context<AppEnv>): PushContext {
  return { db: c.env.DB, origin: new URL(c.req.url).origin };
}
