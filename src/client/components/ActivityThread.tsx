// Verlauf eines Auftrags: Nachrichten zwischen Besitzer und Admin, dazwischen die Statuswechsel. Wer den Verlauf
// sieht, hat ihn gelesen (Punkt/Zähler in den Listen verschwindet).

import { LoaderCircle, MessageCircle, Send, Trash2, Upload } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { MAX_COMMENT_LENGTH } from '../../shared/jobs';
import type { Job, JobEvent, SessionUser } from '../../shared/schemas';
import { errorMessage } from '../api/client';
import { useAddComment, useDeleteComment, useJobEvents, useMarkRead } from '../api/queries';
import { useT } from '../i18n';
import { cn } from '../lib/cn';
import { formatDateTime, formatRelative } from '../lib/format';
import { useOnline } from '../lib/online';
import { ConfirmDialog } from './ConfirmDialog';
import { STATUS_ICONS } from './JobBadges';

function Time({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} title={formatDateTime(iso)} className="muted text-xs">
      {formatRelative(iso)}
    </time>
  );
}

function StatusRow({ event }: { event: JobEvent }) {
  const t = useT();
  const status = event.status ?? 'queued';
  const Icon = STATUS_ICONS[status];
  return (
    <li className="flex flex-col items-center gap-1.5 py-1">
      <p className="muted flex items-center gap-1.5 text-center text-xs">
        <Icon className="size-3.5" aria-hidden />
        <span>
          <span className="font-semibold text-stone-700 dark:text-stone-300">{t.api.status[status]}</span>
          {event.user_name ? ` · ${event.user_name}` : ''} · <Time iso={event.created_at} />
        </span>
      </p>
      {event.body && (
        <p className="max-w-[85%] rounded-2xl bg-accent-100 px-3.5 py-2 text-sm break-words whitespace-pre-wrap text-accent-950 dark:bg-accent-950/60 dark:text-accent-100">
          {event.body}
        </p>
      )}
    </li>
  );
}

function CommentRow({
  event,
  own,
  canDelete,
  onDelete,
}: {
  event: JobEvent;
  own: boolean;
  canDelete: boolean;
  onDelete: () => void;
}) {
  const t = useT();
  return (
    <li className={cn('flex flex-col gap-1', own ? 'items-end' : 'items-start')}>
      <div className={cn('flex max-w-[85%] items-end gap-1', own && 'flex-row-reverse')}>
        <p
          className={cn(
            'rounded-2xl px-3.5 py-2 text-sm break-words whitespace-pre-wrap',
            own
              ? 'rounded-br-md bg-accent-500 text-stone-950'
              : 'rounded-bl-md bg-white ring-1 ring-stone-200 dark:bg-stone-800 dark:ring-stone-700',
          )}
        >
          {event.body}
        </p>
        {canDelete && (
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-sm muted shrink-0"
            onClick={onDelete}
            aria-label={t.activity.deleteMessage}
            title={t.activity.deleteMessage}
          >
            <Trash2 className="size-4" />
          </button>
        )}
      </div>
      <p className="px-1 text-xs">
        <span className="muted font-semibold">
          {own ? t.activity.you : (event.user_name ?? t.activity.deletedPerson)}
        </span>
        <span className="muted"> · </span>
        <Time iso={event.created_at} />
      </p>
    </li>
  );
}

export function ActivityThread({ job, user }: { job: Job; user: SessionUser }) {
  const t = useT();
  const { data: events, isPending, isError } = useJobEvents(job.id);
  const add = useAddComment(job.id);
  const remove = useDeleteComment(job.id);
  const markRead = useMarkRead();
  const online = useOnline();
  const [text, setText] = useState('');
  const [confirm, setConfirm] = useState<JobEvent | null>(null);
  const inputId = useId();
  const markedRef = useRef(0);

  // Gelesen bis zum neuesten Eintrag, sobald er angezeigt wird.
  const lastId = events?.at(-1)?.id ?? 0;
  useEffect(() => {
    if (lastId > markedRef.current && (job.unread_count > 0 || markedRef.current === 0)) {
      markedRef.current = lastId;
      markRead.mutate({ jobId: job.id, lastEventId: lastId });
    }
    // Absichtlich ohne `markRead`: nur bei neuen Einträgen oder neuer Ungelesen-Zahl auslösen.
  }, [lastId, job.id, job.unread_count]);

  const trimmed = text.trim();
  const isOwner = job.user_id === user.id;
  const partner = isOwner ? t.activity.admin : job.user_name;

  function send() {
    if (!trimmed) return;
    add.mutate(trimmed, { onSuccess: () => setText('') });
  }

  return (
    <section className="space-y-3" aria-labelledby={`${inputId}-title`}>
      <h2 id={`${inputId}-title`} className="section-title flex items-center gap-1.5">
        <MessageCircle className="size-4" aria-hidden />
        {t.activity.title}
      </h2>

      <ol className="space-y-3" aria-live="polite">
        <li className="muted flex items-center justify-center gap-1.5 text-xs">
          <Upload className="size-3.5" aria-hidden />
          {isOwner ? t.activity.submitted : t.activity.submittedBy(job.user_name)} ·{' '}
          <Time iso={job.created_at} />
        </li>
        {isPending && (
          <li className="muted flex justify-center">
            <LoaderCircle className="size-5 animate-spin" aria-label={t.activity.loading} />
          </li>
        )}
        {isError && (
          <li className="text-center text-sm text-red-700 dark:text-red-400">{t.activity.loadFailed}</li>
        )}
        {events?.map((event) =>
          event.kind === 'status' ? (
            <StatusRow key={event.id} event={event} />
          ) : (
            <CommentRow
              key={event.id}
              event={event}
              own={event.user_id === user.id}
              canDelete={event.user_id === user.id || user.role === 'admin'}
              onDelete={() => setConfirm(event)}
            />
          ),
        )}
      </ol>

      <form
        className="card space-y-2 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <label htmlFor={inputId} className="sr-only">
          {t.activity.messageTo(partner)}
        </label>
        <textarea
          id={inputId}
          className="input min-h-20 py-2.5"
          rows={2}
          maxLength={MAX_COMMENT_LENGTH}
          placeholder={`${t.activity.messageTo(partner)} …`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Strg/⌘ + Enter schickt ab, Enter allein macht eine neue Zeile.
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              send();
            }
          }}
          disabled={add.isPending}
        />
        {add.isError && <p className="text-sm text-red-700 dark:text-red-400">{errorMessage(add.error)}</p>}
        <div className="flex items-center justify-between gap-2">
          <p className="muted text-xs">
            {isOwner ? t.activity.notifiesAdmin : t.activity.notifiesUser(job.user_name)}
          </p>
          <button
            type="submit"
            className="btn btn-primary shrink-0"
            disabled={!trimmed || add.isPending || !online}
            title={online ? undefined : t.common.offlineHint}
          >
            {add.isPending ? (
              <LoaderCircle className="size-5 animate-spin" aria-hidden />
            ) : (
              <Send className="size-5" aria-hidden />
            )}
            {t.activity.send}
          </button>
        </div>
      </form>

      <ConfirmDialog
        open={confirm !== null}
        title={t.activity.deleteTitle}
        message={t.activity.deleteText(confirm?.body ?? '')}
        confirmLabel={t.common.delete}
        pending={remove.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          if (confirm) remove.mutate(confirm.id, { onSuccess: () => setConfirm(null) });
        }}
      />
    </section>
  );
}
