// Switching notifications on/off (page “More”), the switch per kind of notification, and the hint banner on
// “My jobs”.

import { Bell, BellOff, BellRing, LoaderCircle, Send, Share, X } from 'lucide-react';
import { useState } from 'react';
import type { Role } from '../../shared/jobs';
import { PUSH_EVENT_INFO, pushEventsFor, type PushAudience, type PushEvent } from '../../shared/pushEvents';
import { api, errorMessage } from '../api/client';
import { useCurrentUser, usePushPreferences, useSetPushPreference } from '../api/queries';
import { useT } from '../i18n';
import { cn } from '../lib/cn';
import { usePush } from '../lib/push';
import { toast } from '../lib/toast';

export function PushSettings({ isAdmin }: { isAdmin: boolean }) {
  const t = useT();
  const { state, busy, enable, disable } = usePush(useCurrentUser()?.id ?? null);
  const [testing, setTesting] = useState(false);

  async function test() {
    setTesting(true);
    try {
      const result = await api.pushTest();
      if (result.sent > 0) toast.success(t.push.testSent);
      else toast.error(t.push.testFailed);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setTesting(false);
    }
  }

  async function toggle() {
    try {
      if (state === 'on') await disable();
      else await enable();
    } catch (err) {
      toast.error(t.push.failed(errorMessage(err)));
    }
  }

  const on = state === 'on';
  const actionable = state === 'on' || state === 'off';
  const Icon = on ? BellRing : state === 'denied' || state === 'unsupported' ? BellOff : Bell;

  return (
    <div className="card divide-y divide-stone-200 dark:divide-stone-800">
      <div className="flex min-h-16 items-center gap-3 px-4 py-3">
        <Icon className={cn('size-5 shrink-0', on ? 'text-accent-ink' : 'muted')} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{t.push.title}</span>
          <span className="muted block text-xs">
            {state ? t.push.state[state] : t.push.checking}
            {state === 'on' && isAdmin ? t.push.adminToo : ''}
          </span>
        </span>
        {actionable && (
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-label={t.push.switchLabel}
            disabled={busy}
            onClick={() => void toggle()}
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center"
          >
            <span className={cn('toggle', on && 'toggle-on')} aria-hidden>
              <span>{busy && <LoaderCircle className="size-3 animate-spin text-stone-500" />}</span>
            </span>
          </button>
        )}
      </div>
      {on && (
        <button
          type="button"
          className="flex min-h-12 w-full items-center gap-3 px-4 text-left text-sm hover:bg-stone-50 dark:hover:bg-stone-800/40"
          onClick={() => void test()}
          disabled={testing}
        >
          {testing ? (
            <LoaderCircle className="muted size-5 animate-spin" aria-hidden />
          ) : (
            <Send className="muted size-5" aria-hidden />
          )}
          {t.push.sendTest}
        </button>
      )}
    </div>
  );
}

/**
 * A switch per kind of notification (AP-40), stored with the person and so the same on every device. The rows come
 * from the role at once; a switch waits for the stored value before it can be used, so it never shows a default
 * that is not the person's.
 */
export function PushEventSettings({ role, slices = true }: { role: Role; slices?: boolean }) {
  const t = useT();
  const e = t.push.events;
  const { data, isError } = usePushPreferences();
  const set = useSetPushPreference();
  const stored = new Map(data?.map((entry) => [entry.event, entry.enabled]));
  const groups: PushAudience[] = role === 'admin' ? ['owner', 'admin'] : ['owner'];
  // The end of a slicing only for a person who may slice (`slicing.own`; admins always).
  const events = pushEventsFor(role).filter((event) => slices || event !== 'slicing_ended');

  const row = (event: PushEvent) => {
    const on = stored.get(event);
    const detail = e.detail[event];
    const busy = set.isPending && set.variables.event === event;
    return (
      <div key={event} className="flex min-h-14 items-center gap-3 px-4 py-2">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{e.label[event]}</span>
          {detail && <span className="muted block text-xs">{detail}</span>}
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={on === true}
          aria-label={e.label[event]}
          aria-busy={on === undefined || busy}
          disabled={on === undefined}
          onClick={() => on !== undefined && set.mutate({ event, enabled: !on })}
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center disabled:opacity-50"
        >
          <span className={cn('toggle', on && 'toggle-on')} aria-hidden>
            <span>{busy && <LoaderCircle className="size-3 animate-spin text-stone-500" />}</span>
          </span>
        </button>
      </div>
    );
  };

  return (
    <div className="card divide-y divide-stone-200 dark:divide-stone-800">
      <div className="px-4 pt-3 pb-2">
        <p className="font-medium">{e.title}</p>
        <p className="muted text-xs">{isError ? e.loadFailed : `${e.hint} ${e.always[role]}`}</p>
      </div>
      {groups.map((group) => (
        <div
          key={group}
          role="group"
          aria-label={e.groups[group]}
          className="divide-y divide-stone-200 dark:divide-stone-800"
        >
          {groups.length > 1 && <p className="muted px-4 py-2 text-xs font-semibold">{e.groups[group]}</p>}
          {events.filter((event) => PUSH_EVENT_INFO[event].audience === group).map(row)}
        </div>
      ))}
    </div>
  );
}

const DISMISS_KEY = 'pq-push-banner-dismissed';

/** One-time hint on “My jobs” while notifications are off but possible. */
export function PushBanner() {
  const t = useT();
  const { state, busy, enable } = usePush(useCurrentUser()?.id ?? null);
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISS_KEY) === '1');
  if (dismissed || (state !== 'off' && state !== 'ios-install')) return null;

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, '1');
    setDismissed(true);
  };

  return (
    <div className="card flex items-start gap-3 p-3" role="note">
      {state === 'ios-install' ? (
        <Share className="mt-0.5 size-5 shrink-0 text-accent-ink" aria-hidden />
      ) : (
        <BellRing className="mt-0.5 size-5 shrink-0 text-accent-ink" aria-hidden />
      )}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">
          {state === 'ios-install' ? t.push.bannerIosTitle : t.push.bannerTitle}
        </p>
        <p className="muted text-xs">{state === 'ios-install' ? t.push.bannerIosText : t.push.bannerText}</p>
        {state === 'off' && (
          <button
            type="button"
            className="btn btn-primary btn-sm mt-2"
            disabled={busy}
            onClick={() =>
              void enable()
                .then(() => dismiss())
                .catch((err: unknown) => toast.error(t.push.failed(errorMessage(err))))
            }
          >
            {busy && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
            {t.push.enable}
          </button>
        )}
      </div>
      <button
        type="button"
        className="btn btn-ghost btn-icon btn-sm -mt-1 -mr-1"
        onClick={dismiss}
        aria-label={t.push.hideHint}
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
