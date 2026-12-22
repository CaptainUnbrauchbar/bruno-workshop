// Pushes of slicing (to-dos `slicing-for-users`, `slicing-done-push`): the end of a slicing to whoever started it –
// the person through the app, the admins for one of the slicing view – and, for the admins, a requester's result
// that waits on hold to be printed. Called after `slicing_ended` was taken (routes/bridge.ts).

import { SLICED_BY_ADMIN, type SlicingEndedData } from '../../shared/userSlicing';
import { notifyUsers, shorten, type PushContext } from './push';
import { adminsWithPushOn, withPushOn } from './pushPreferences';
import type { EndedSlicing } from './userSlicing';

interface RequestFacts {
  title: string;
  user_name: string;
}

async function requestFacts(db: D1Database, requestId: number): Promise<RequestFacts | null> {
  return db
    .prepare(
      'SELECT j.title, u.name AS user_name FROM jobs j JOIN users u ON u.id = j.user_id WHERE j.id = ?',
    )
    .bind(requestId)
    .first<RequestFacts>();
}

/** What the push of an ended slicing is called: one an admin was faster with did not fail. */
export const endTitle = ({ status, error }: SlicingEndedData) =>
  status === 'done'
    ? 'slicingDoneTitle'
    : status === 'cancelled'
      ? 'slicingCancelledTitle'
      : error?.code === SLICED_BY_ADMIN
        ? 'slicingNotNeededTitle'
        : 'slicingFailedTitle';

async function notifyOne(ctx: PushContext, ended: EndedSlicing): Promise<void> {
  const { data } = ended;
  const facts = await requestFacts(ctx.db, data.request_id);
  if (!facts) return;
  const title = shorten(facts.title, 80);
  const plate = ended.row?.plate ?? data.plate;
  const tag = `slicing-${data.request_id}-${data.file_id}${plate === null ? '' : `-${plate}`}`;
  const page = `${data.request_id}/slice/${data.file_id}${plate === null ? '' : `?plate=${plate}`}`;
  if (ended.origin === 'admin') {
    const admins = await adminsWithPushOn(ctx.db, 'slicing_ended');
    await notifyUsers(ctx, admins, (m, lang) => ({
      title: m.push.machine[endTitle(data)],
      body: data.error ? `${title}: ${data.error.message[lang]}` : title,
      url: `/admin/job/${page}`,
      tag,
    }));
    return;
  }
  const owner = await withPushOn(ctx.db, 'slicing_ended', [ended.row.user_id]);
  const admins =
    data.status === 'done'
      ? (await adminsWithPushOn(ctx.db, 'request_sliced')).filter((id) => id !== ended.row.user_id)
      : [];
  await Promise.all([
    notifyUsers(ctx, owner, (m, lang) => ({
      title: m.push.machine[endTitle(data)],
      body: data.error ? `${title}: ${data.error.message[lang]}` : title,
      url: `/job/${page}`,
      tag,
    })),
    notifyUsers(ctx, admins, (m) => ({
      title: m.push.machine.slicedTitle,
      body: m.push.machine.slicedBody(facts.user_name, title),
      url: `/admin/job/${data.request_id}`,
      tag: `sliced-${data.request_id}`,
    })),
  ]);
}

export async function notifySlicingsEnded(
  ctx: PushContext,
  slicings: readonly EndedSlicing[],
): Promise<void> {
  await Promise.all(slicings.map((ended) => notifyOne(ctx, ended)));
}
