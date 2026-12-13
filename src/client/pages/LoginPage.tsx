// Anmeldung mit Name und PIN. Das PIN-Feld zeigt eine Zahlentastatur, per Umschalter auch Buchstaben.

import { Eye, EyeOff, Keyboard, LoaderCircle, Printer } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { errorMessage } from '../api/client';
import { useAuthStatus, useLogin } from '../api/queries';
import { APP_NAME } from '../lib/appConfig';

/** Nur interne Pfade als Rücksprungziel zulassen (kein Open Redirect). */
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
  // Schon angemeldet: direkt weiter (Admins zur Warteschlange).
  useEffect(() => {
    if (user) void navigate(next ?? (user.role === 'admin' ? '/admin' : '/'), { replace: true });
  }, [user, navigate, next]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (name.trim() === '' || pin === '') {
      setError('Bitte Name und PIN eingeben.');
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
            // egal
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
      <title>{`Anmelden · ${APP_NAME}`}</title>
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          <span className="flex size-16 items-center justify-center rounded-2xl bg-accent-400 text-stone-950 shadow-sm">
            <Printer className="size-8" aria-hidden />
          </span>
          <h1 className="text-2xl font-bold">{APP_NAME}</h1>
          <p className="muted text-sm">3D- und Papierdruck einreichen und verfolgen</p>
        </div>

        {status.data?.setup_required ? (
          <div role="alert" className="card space-y-2 p-5">
            <p className="font-semibold">Noch kein Zugang angelegt</p>
            <p className="muted text-sm">
              Lege den ersten Admin im Projektordner an:{' '}
              <code className="text-stone-800 dark:text-stone-200">
                npm run user:create -- --name &quot;Dein Name&quot; --admin --remote
              </code>
              . Details stehen in <code>docs/DEPLOY.md</code>.
            </p>
          </div>
        ) : (
          <form onSubmit={submit} className="card space-y-4 p-5" noValidate>
            <div>
              <label htmlFor={nameId} className="label">
                Name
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
                PIN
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
                  aria-label={visible ? 'PIN verbergen' : 'PIN anzeigen'}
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
              {login.isPending ? 'Prüfe …' : 'Anmelden'}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm w-full"
              onClick={() => setNumeric((n) => !n)}
            >
              <Keyboard className="size-4" aria-hidden />
              {numeric ? 'Tastatur mit Buchstaben' : 'Zahlentastatur'}
            </button>
            <p className="muted text-center text-xs">
              Noch keinen Zugang? Frag den Admin. Dieses Gerät bleibt angemeldet, solange du es mindestens
              alle 180 Tage benutzt.
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
