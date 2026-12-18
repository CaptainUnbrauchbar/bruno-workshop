// Web Push: key for the browser, register and unregister devices, test message.

import { createRoute } from '@hono/zod-openapi';
import {
  PushKeySchema,
  PushPreferencesPatchSchema,
  PushPreferencesSchema,
  PushSubscriptionSchema,
  PushTestResultSchema,
  PushUnsubscribeSchema,
} from '../../shared/schemas';
import { pushContext } from '../lib/background';
import { createRouter, errorResponses, jsonBody, jsonContent } from '../lib/openapi';
import { deleteSubscription, getVapidKeys, notifyUsers, saveSubscription } from '../services/push';
import { getPushPreferences, setPushPreferences } from '../services/pushPreferences';

const tags = ['Notifications'];
const app = createRouter();

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/push/key',
    tags,
    summary: 'VAPID key',
    description: 'Public key for `pushManager.subscribe({ applicationServerKey })`.',
    responses: { 200: jsonContent(PushKeySchema, 'Key') },
  }),
  async (c) => c.json({ public_key: (await getVapidKeys(c.env.DB)).publicKey }, 200),
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/push/subscriptions',
    tags,
    summary: 'Register a device',
    description:
      'Stores the push subscription of this browser for the signed-in person. Notifications come for a new ' +
      'status, new messages and (admins) new jobs and what the printer reports; which of them: ' +
      '`/api/push/preferences`.',
    request: { body: jsonBody(PushSubscriptionSchema) },
    responses: { 204: { description: 'Saved' }, 400: errorResponses[400] },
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
    summary: 'Unregister a device',
    request: { body: jsonBody(PushUnsubscribeSchema) },
    responses: {
      204: { description: 'Removed (also when it was not registered)' },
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
    summary: 'Test message',
    description: 'Sends a test message to all devices of the signed-in person.',
    responses: { 200: jsonContent(PushTestResultSchema, 'Result') },
  }),
  async (c) => {
    const result = await notifyUsers(pushContext(c), [c.get('user').id], (m) => ({
      title: m.push.testTitle,
      body: m.push.testBody,
      url: '/more',
      tag: 'test',
    }));
    return c.json(result, 200);
  },
);

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/push/preferences',
    tags,
    summary: 'Your switches per kind of notification',
    description:
      'Which notifications you get, on all your devices: the status of your own requests (started, finished, ' +
      'the rest) and, for admins, what the printer reports (print finished, paused by the printer, HMS error). ' +
      '`default` is what applies until you set a switch.',
    responses: { 200: jsonContent(PushPreferencesSchema, 'Your switches') },
  }),
  async (c) => c.json({ preferences: await getPushPreferences(c.env.DB, c.get('user')) }, 200),
);

app.openapi(
  createRoute({
    method: 'patch',
    path: '/api/push/preferences',
    tags,
    summary: 'Set switches',
    description:
      'Sets only the switches named; the others stay. Always your own: there is no way to set somebody else’s. ' +
      'A switch for admins only is a 400 for everybody else.',
    request: { body: jsonBody(PushPreferencesPatchSchema) },
    responses: { 200: jsonContent(PushPreferencesSchema, 'Your switches now'), 400: errorResponses[400] },
  }),
  async (c) =>
    c.json({ preferences: await setPushPreferences(c.env.DB, c.get('user'), c.req.valid('json')) }, 200),
);

export default app;
