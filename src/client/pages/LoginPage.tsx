// Sign-in with name and PIN. The PIN field shows a number keyboard, letters too through a toggle. Beside the form
// (above it on the phone) a dark panel in the colour of the navigation: the app's logo and name, its tagline and,
// on the desktop, a small queue of tickets as decoration – only figures and status words, no invented jobs.

import { Eye, EyeOff, Keyboard, LoaderCircle } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { errorMessage } from '../api/client';
import { useAuthStatus, useLogin } from '../api/queries';
import { AppLogo } from '../components/AppLogo';
import { StatusLight } from '../components/JobBadges';
import { useT } from '../i18n';
import { appName, loginTexts } from '../lib/appConfig';
import { cn } from '../lib/cn';

/** Allow only internal paths as the return target (no open redirect). */
function safeNext(value: string | null): string | null {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/login')
    ? value
    : null;
}

const LAST_NAME_KEY = 'last-login-name';

/** Decoration of the panel: the queue as three tickets, one printing and two waiting, moving up one by one. */
function QueueArt() {
  const t = useT();
  return (
    <div aria-hidden className="flex w-full max-w-[24rem] flex-col gap-3 [--notch:var(--rail)]">
      {([null, 1, 2] as const).map((place, index) => (
        <div
          key={index}
          className="ticket"
          style={{ marginLeft: `${index * 1.75}rem`, marginRight: `${(2 - index) * 1.75}rem` }}
        >
          <div className={cn('ticket-stub', place === null && 'gap-1.5')}>
            {place === null ? (
              <>
                <div className="plate plate-run">
                  <i />
                </div>
                <span className="lbl text-accent-ink">{t.jobs.stub.printing}</span>
              </>
            ) : (
              <>
                <span className="lbl">{t.jobs.placeShort}</span>
                <span className="place">{String(place).padStart(2, '0')}</span>
              </>
            )}
          </div>
          <div className="flex flex-1 flex-col justify-center gap-2.5 px-4 py-3">
            <StatusLight status={place === null ? 'printing' : 'queued'} />
            <span className="h-2.5 w-4/5 rounded-full bg-line" />
            <span className="h-2 w-1/2 rounded-full bg-sunk" />
          </div>
        </div>
      ))}
    </div>
  );
}

function readLastName(): string {
  try {
    return localStorage.getItem(LAST_NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function LoginPage() {
  const t = useT();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const navigate = useNavigate();
  const status = useAuthStatus();
  const login = useLogin();
  const [name, setName] = useState(readLastName);
  const [pin, setPin] = useState('');
  const [visible, setVisible] = useState(false);
  const [numeric, setNumeric] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const texts = loginTexts();
  const nameId = useId();
  const pinId = useId();

  const user = status.data?.user;
  // Already signed in: go straight on (admins to the queue).
  useEffect(() => {
    if (user) void navigate(next ?? (user.role === 'admin' ? '/admin' : '/'), { replace: true });
  }, [user, navigate, next]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (name.trim() === '' || pin === '') {
      setError(t.login.missing);
      return;
    }
    setError(null);
    login.mutate(
      { name: name.trim(), pin },
      {
        onSuccess: () => {
          try {
            localStorage.setItem(LAST_NAME_KEY, name.trim());
          } catch {
            // does not matter
          }
        },
        onError: (err) => {
          setPin('');
          setError(errorMessage(err));
        },
      },
    );
  }

  return (
    <div className="flex min-h-dvh flex-col lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(28rem,1fr)]">
      <title>{`${t.login.title} · ${appName()}`}</title>
      <aside className="relative overflow-hidden bg-rail px-6 pt-10 pb-8 text-rail-ink lg:flex lg:min-h-dvh lg:flex-col lg:justify-between lg:gap-10 lg:p-12 xl:p-16">
        {/* Layer lines, as a print grows. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 [background-image:repeating-linear-gradient(to_bottom,var(--rail-2)_0_1px,transparent_1px_8px)]"
        />
        <p className="relative flex items-center gap-3">
          <AppLogo className="size-10" />
          <span className="font-display text-lg leading-tight font-semibold tracking-tight">
            {texts.title}
          </span>
        </p>
        <div className="relative hidden justify-center lg:flex">
          <QueueArt />
        </div>
        <div className="relative mt-6 max-w-xl lg:mt-0">
          <p className="font-display text-[1.625rem] leading-tight font-semibold tracking-tight lg:text-4xl">
            {texts.tagline ?? t.login.tagline}
          </p>
          {texts.footer && (
            <p className="mt-3 text-sm text-rail-muted lg:mt-4 lg:text-base">{texts.footer}</p>
          )}
        </div>
      </aside>

      <main className="flex flex-1 items-center justify-center px-4 py-8 lg:px-12">
        <div className="w-full max-w-sm">
          <h1 className="mb-6 text-[1.75rem] leading-tight font-semibold">{t.login.title}</h1>
          {status.data?.setup_required ? (
            <div role="alert" className="card space-y-2 p-5">
              <p className="font-semibold">{t.login.setupTitle}</p>
              <p className="muted text-sm">
                {t.login.setupBefore}{' '}
                <code className="text-ink">
                  npm run user:create -- --name &quot;{t.login.setupNamePlaceholder}&quot; --admin --remote
                </code>
                . {t.login.setupAfter} <code>docs/DEPLOY.md</code>.
              </p>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4" noValidate>
              <div>
                <label htmlFor={nameId} className="label">
                  {t.login.name}
                </label>
                <input
                  id={nameId}
                  className="input"
                  autoComplete="username"
                  autoCapitalize="words"
                  autoCorrect="off"
                  spellCheck={false}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  enterKeyHint="next"
                />
              </div>
              <div>
                <label htmlFor={pinId} className="label">
                  {t.login.pin}
                </label>
                <div className="relative">
                  <input
                    id={pinId}
                    className="input figure h-16 pr-14 text-center text-3xl tracking-[0.3em]"
                    type={visible ? 'text' : 'password'}
                    inputMode={numeric ? 'numeric' : 'text'}
                    autoComplete="current-password"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? `${pinId}-error` : undefined}
                    enterKeyHint="go"
                  />
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon absolute top-1/2 right-1 -translate-y-1/2"
                    onClick={() => setVisible((v) => !v)}
                    aria-label={visible ? t.login.hidePin : t.login.showPin}
                    aria-pressed={visible}
                  >
                    {visible ? (
                      <EyeOff className="size-5" aria-hidden />
                    ) : (
                      <Eye className="size-5" aria-hidden />
                    )}
                  </button>
                </div>
              </div>
              {error && (
                <p id={`${pinId}-error`} role="alert" className="field-error">
                  {error}
                </p>
              )}
              <button type="submit" className="btn btn-primary w-full" disabled={login.isPending}>
                {login.isPending && <LoaderCircle className="size-5 animate-spin" aria-hidden />}
                {login.isPending ? t.login.checking : t.login.submit}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm w-full"
                onClick={() => setNumeric((n) => !n)}
              >
                <Keyboard className="size-4" aria-hidden />
                {numeric ? t.login.letterKeyboard : t.login.numberKeyboard}
              </button>
              <p className="muted text-center text-xs">{t.login.footer}</p>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
