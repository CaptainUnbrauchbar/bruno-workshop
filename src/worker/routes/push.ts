// Web Push: Schlüssel für den Browser, Geräte an- und abmelden, Testnachricht.

import { createRoute } from '@hono/zod-openapi';
import {
  PushKeySchema,
  PushSubscriptionSchema,
  PushTestResultSchema,
  PushUnsubscribeSchema,
} from '../../shared/schemas';
import { pushContext } from '../lib/background';
import { createRouter, errorResponses, jsonBody, jsonContent } from '../lib/openapi';
import { deleteSubscription, getVapidKeys, notifyUsers, saveSubscription } from '../services/push';

const tags = ['Benachrichtigungen'];
const app = createRouter();

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/push/key',
    tags,
    summary: 'VAPID-Schlüssel',
    description: 'Öffentlicher Schlüssel für `pushManager.subscribe({ applicationServerKey })`.',
    responses: { 200: jsonContent(PushKeySchema, 'Schlüssel') },
  }),
  async (c) => c.json({ public_key: (await getVapidKeys(c.env.DB)).publicKey }, 200),
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/push/subscriptions',
    tags,
    summary: 'Gerät anmelden',
    description:
      'Speichert das Push-Abo dieses Browsers für die angemeldete Person. Benachrichtigt wird bei neuem Status, ' +
      'neuen Nachrichten und (Admins) neuen Aufträgen.',
    request: { body: jsonBody(PushSubscriptionSchema) },
    responses: { 204: { description: 'Gespeichert' }, 400: errorResponses[400] },
  }),
  async (c) => {
    await saveSubscription(c.env.DB, c.get('user').id, c.req.valid('json'));
    return c.body(null, 204);
  },
);

app.openapi(
  createRoute({
    method: 'delete',
    path: '/api/push/subscriptions',
    tags,
    summary: 'Gerät abmelden',
    request: { body: jsonBody(PushUnsubscribeSchema) },
    responses: {
      204: { description: 'Entfernt (auch wenn es nicht angemeldet war)' },
      400: errorResponses[400],
    },
  }),
  async (c) => {
    await deleteSubscription(c.env.DB, c.get('user').id, c.req.valid('json').endpoint);
    return c.body(null, 204);
  },
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/push/test',
    tags,
    summary: 'Testnachricht',
    description: 'Schickt eine Testnachricht an alle Geräte der angemeldeten Person.',
    responses: { 200: jsonContent(PushTestResultSchema, 'Ergebnis') },
  }),
  async (c) => {
    const result = await notifyUsers(pushContext(c), [c.get('user').id], {
      title: 'Benachrichtigungen funktionieren',
      body: 'So erfährst du, wenn sich bei deinen Druckaufträgen etwas tut.',
      url: '/more',
      tag: 'test',
    });
    return c.json(result, 200);
  },
);

export default app;
