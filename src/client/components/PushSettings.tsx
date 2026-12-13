// Benachrichtigungen ein-/ausschalten (Seite „Mehr“) und Hinweis-Banner auf „Meine Aufträge“.

import { Bell, BellOff, BellRing, LoaderCircle, Send, Share, X } from 'lucide-react';
import { useState } from 'react';
import { api, errorMessage } from '../api/client';
import { useT } from '../i18n';
import { cn } from '../lib/cn';
import { usePush } from '../lib/push';
import { toast } from '../lib/toast';

export function PushSettings({ isAdmin }: { isAdmin: boolean }) {
  const t = useT();
  const { state, busy, enable, disable } = usePush();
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
        <Icon
          className={cn('size-5 shrink-0', on ? 'text-accent-600 dark:text-accent-400' : 'muted')}
          aria-hidden
        />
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
            className={cn(
              'relative inline-flex h-8 w-14 shrink-0 items-center rounded-full transition',
              on ? 'bg-accent-500' : 'bg-stone-300 dark:bg-stone-700',
            )}
          >
            <span
              className={cn(
                'inline-flex size-6 items-center justify-center rounded-full bg-white shadow transition',
                on ? 'translate-x-7' : 'translate-x-1',
              )}
            >
              {busy && <LoaderCircle className="size-4 animate-spin text-stone-500" aria-hidden />}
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

const DISMISS_KEY = 'pq-push-banner-dismissed';

/** Einmaliger Hinweis auf „Meine Aufträge“, solange Benachrichtigungen aus, aber möglich sind. */
export function PushBanner() {
  const t = useT();
  const { state, busy, enable } = usePush();
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISS_KEY) === '1');
  if (dismissed || (state !== 'off' && state !== 'ios-install')) return null;

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, '1');
    setDismissed(true);
  };

  return (
    <div className="card flex items-start gap-3 p-3" role="note">
      {state === 'ios-install' ? (
        <Share className="mt-0.5 size-5 shrink-0 text-accent-600 dark:text-accent-400" aria-hidden />
      ) : (
        <BellRing className="mt-0.5 size-5 shrink-0 text-accent-600 dark:text-accent-400" aria-hidden />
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
