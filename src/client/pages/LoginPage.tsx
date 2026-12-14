// Sign-in with name and PIN. The PIN field shows a number keyboard, letters too through a toggle.

import { Eye, EyeOff, Keyboard, LoaderCircle, Printer } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { errorMessage } from '../api/client';
import { useAuthStatus, useLogin } from '../api/queries';
import { useT } from '../i18n';
import { appName } from '../lib/appConfig';

/** Allow only internal paths as the return target (no open redirect). */
function safeNext(value: string | null): string | null {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/login')
    ? value
    : null;
}

const LAST_NAME_KEY = 'last-login-name';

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
    <div className="flex min-h-dvh items-center justify-center bg-stone-100 px-4 py-10 dark:bg-stone-950">
      <title>{`${t.login.title} · ${appName()}`}</title>
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          <span className="flex size-16 items-center justify-center rounded-2xl bg-accent-400 text-stone-950 shadow-sm">
            <Printer className="size-8" aria-hidden />
          </span>
          <h1 className="text-2xl font-bold">{appName()}</h1>
          <p className="muted text-sm">{t.login.tagline}</p>
        </div>

        {status.data?.setup_required ? (
          <div role="alert" className="card space-y-2 p-5">
            <p className="font-semibold">{t.login.setupTitle}</p>
            <p className="muted text-sm">
              {t.login.setupBefore}{' '}
              <code className="text-stone-800 dark:text-stone-200">
                npm run user:create -- --name &quot;{t.login.setupNamePlaceholder}&quot; --admin --remote
              </code>
              . {t.login.setupAfter} <code>docs/DEPLOY.md</code>.
            </p>
          </div>
        ) : (
          <form onSubmit={submit} className="card space-y-4 p-5" noValidate>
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
                  className="input h-16 pr-14 text-center text-3xl tracking-[0.3em]"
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
    </div>
  );
}
