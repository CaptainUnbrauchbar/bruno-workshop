// Passwort ändern (Mehr › Konto): aktuelles Passwort bestätigen, neues zweimal eingeben.

import { Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../../shared/password';
import { ApiError, errorMessage } from '../api/client';
import { useChangePassword } from '../api/queries';
import { useT } from '../i18n';
import { cn } from '../lib/cn';
import { useOnline } from '../lib/online';
import { toast } from '../lib/toast';
import { BottomSheet } from './BottomSheet';

type FieldName = 'current' | 'next' | 'repeat';
type FormError = { field: FieldName | null; message: string };

// Feldnamen der API auf die Felder des Formulars.
const API_FIELDS: Record<string, FieldName> = { current_password: 'current', new_password: 'next' };

export function PasswordSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  return (
    <BottomSheet open={open} onClose={onClose} title={t.password.title} description={t.password.description}>
      <PasswordForm onClose={onClose} />
    </BottomSheet>
  );
}

function PasswordForm({ onClose }: { onClose: () => void }) {
  const t = useT();
  const change = useChangePassword();
  const online = useOnline();
  const [values, setValues] = useState<Record<FieldName, string>>({ current: '', next: '', repeat: '' });
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const id = useId();

  function validate(): FormError | null {
    if (values.current === '') return { field: 'current', message: t.password.currentRequired };
    if (values.next.length < PASSWORD_MIN_LENGTH) {
      return { field: 'next', message: t.password.tooShort(PASSWORD_MIN_LENGTH) };
    }
    if (values.next === values.current) {
      return { field: 'next', message: t.password.same };
    }
    if (values.repeat !== values.next) {
      return { field: 'repeat', message: t.password.mismatch };
    }
    return null;
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const invalid = validate();
    setError(invalid);
    if (invalid) return;
    change.mutate(
      { current_password: values.current, new_password: values.next },
      {
        onSuccess: () => {
          toast.success(t.password.changed);
          onClose();
        },
        onError: (err) => {
          const detail = err instanceof ApiError ? err.details[0] : undefined;
          const field = detail ? (API_FIELDS[detail.path] ?? null) : null;
          if (field === 'current') setValues((v) => ({ ...v, current: '' }));
          setError({ field, message: detail?.message ?? errorMessage(err) });
        },
      },
    );
  }

  const fields: { name: FieldName; label: string; autoComplete: string; hint?: string }[] = [
    { name: 'current', label: t.password.current, autoComplete: 'current-password' },
    {
      name: 'next',
      label: t.password.next,
      autoComplete: 'new-password',
      hint: t.password.nextHint(PASSWORD_MIN_LENGTH),
    },
    { name: 'repeat', label: t.password.repeat, autoComplete: 'new-password' },
  ];

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {fields.map(({ name, label, autoComplete, hint }, index) => {
        const fieldError = error?.field === name ? error.message : null;
        const inputId = `${id}-${name}`;
        return (
          <div key={name}>
            <label htmlFor={inputId} className="label">
              {label}
            </label>
            <input
              id={inputId}
              className={cn('input', fieldError && 'input-invalid')}
              type={visible ? 'text' : 'password'}
              autoComplete={autoComplete}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={PASSWORD_MAX_LENGTH}
              enterKeyHint={index === fields.length - 1 ? 'done' : 'next'}
              data-autofocus={index === 0 ? true : undefined}
              value={values[name]}
              onChange={(e) => setValues((v) => ({ ...v, [name]: e.target.value }))}
              aria-invalid={fieldError ? true : undefined}
              aria-describedby={fieldError ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined}
            />
            {fieldError ? (
              <p id={`${inputId}-error`} role="alert" className="field-error">
                {fieldError}
              </p>
            ) : (
              hint && (
                <p id={`${inputId}-hint`} className="muted mt-1 text-xs">
                  {hint}
                </p>
              )
            )}
          </div>
        );
      })}

      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => setVisible((v) => !v)}
        aria-pressed={visible}
      >
        {visible ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
        {visible ? t.password.hide : t.password.show}
      </button>

      {error && error.field === null && (
        <p role="alert" className="field-error">
          {error.message}
        </p>
      )}
      {!online && <p className="muted text-sm">{t.common.offlineHint}</p>}

      <button type="submit" className="btn btn-primary w-full" disabled={change.isPending || !online}>
        {change.isPending && <LoaderCircle className="size-5 animate-spin" aria-hidden />}
        {change.isPending ? t.common.saving : t.password.title}
      </button>
    </form>
  );
}
