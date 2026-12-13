// Anmeldung mit großem Zahlenfeld (PIN), das per Umschalter auch Buchstaben erlaubt.

import { Eye, EyeOff, Keyboard, LoaderCircle, Lock, Wrench } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ApiError, errorMessage } from '../api/client';
import { useAuthStatus, useLogin } from '../api/queries';
import { appName, useT } from '../i18n';

/** Nur interne Pfade als Rücksprungziel zulassen (kein Open Redirect). */
function safeNext(value: string | null): string {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/login')
    ? value
    : '/';
}

export function LoginPage() {
  const t = useT();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const navigate = useNavigate();
  const status = useAuthStatus();
  const login = useLogin();
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [numeric, setNumeric] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();

  // Schon angemeldet (oder Anmeldung abgeschaltet): direkt weiter.
  useEffect(() => {
    if (status.data?.authenticated) void navigate(next, { replace: true });
  }, [status.data?.authenticated, navigate, next]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password === '') {
      setError(t.login.passwordRequired);
      return;
    }
    setError(null);
    login.mutate(password, {
      onSuccess: () => void navigate(next, { replace: true }),
      onError: (err) => {
        setPassword('');
        setError(err instanceof ApiError ? err.message : errorMessage(err));
      },
    });
  }

  const notConfigured = status.data && !status.data.password_configured && status.data.auth_required;

  return (
    <div className="flex min-h-dvh items-center justify-center bg-stone-100 px-4 py-10 dark:bg-stone-950">
      <title>{`${t.login.title} · ${appName()}`}</title>
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          <span className="flex size-16 items-center justify-center rounded-2xl bg-accent-400 text-stone-950 shadow-sm">
            <Wrench className="size-8" aria-hidden />
          </span>
          <h1 className="text-2xl font-bold">{appName()}</h1>
        </div>

        {notConfigured ? (
          <div role="alert" className="card space-y-2 p-5">
            <p className="font-semibold">{t.login.notConfigured}</p>
            <p className="muted text-sm">
              {t.login.notConfiguredText[0]}
              <code>APP_PASSWORD</code>
              {t.login.notConfiguredText[1]}
              <code>SESSION_SECRET</code>
              {t.login.notConfiguredText[2]}
              <code>docs/DEPLOY.md</code>
              {t.login.notConfiguredText[3]}
            </p>
          </div>
        ) : (
          <form onSubmit={submit} className="card space-y-4 p-5" noValidate>
            <label htmlFor={inputId} className="flex items-center gap-2 font-semibold">
              <Lock className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
              {t.login.label}
            </label>
            <div className="relative">
              <input
                id={inputId}
                // Kein data-autofocus: Auf dem Handy würde sonst sofort die Tastatur die Seite verdecken.
                className="input h-16 pr-14 text-center text-3xl tracking-[0.3em]"
                type={visible ? 'text' : 'password'}
                inputMode={numeric ? 'numeric' : 'text'}
                autoComplete="current-password"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${inputId}-error` : undefined}
              />
              <button
                type="button"
                className="btn btn-ghost btn-icon absolute top-1/2 right-1 -translate-y-1/2"
                onClick={() => setVisible((v) => !v)}
                aria-label={visible ? t.login.hide : t.login.show}
                aria-pressed={visible}
              >
                {visible ? <EyeOff className="size-5" aria-hidden /> : <Eye className="size-5" aria-hidden />}
              </button>
            </div>
            {error && (
              <p id={`${inputId}-error`} role="alert" className="field-error">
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
              {numeric ? t.login.letters : t.login.digits}
            </button>
            <p className="muted text-center text-xs">{t.login.staySignedIn}</p>
          </form>
        )}
      </div>
    </div>
  );
}
