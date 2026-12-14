// Eigene PIN ändern (Mehr › Konto): aktuelle PIN bestätigen, neue zweimal eingeben. Aufbau wie der
// Passwort-Dialog der Inventar-App, aber bewusst mit PIN (einfach auf dem Handy).
// Admins need a longer secret (ADMIN_PIN_MIN): for them the hint and the check say so, and the keyboard offers
// letters. Nothing changes for everybody else.

import { Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { PIN_MAX } from '../../shared/jobs';
import { ApiError, errorMessage } from '../api/client';
import { useChangePin, useCurrentUser } from '../api/queries';
import { useT } from '../i18n';
import { cn } from '../lib/cn';
import { useOnline } from '../lib/online';
import { isValidPin } from '../lib/pinRules';
import { toast } from '../lib/toast';
import { BottomSheet } from './BottomSheet';

type FieldName = 'current' | 'next' | 'repeat';
type FormError = { field: FieldName | null; message: string };

// Feldnamen der API auf die Felder des Formulars.
const API_FIELDS: Record<string, FieldName> = { current_pin: 'current', new_pin: 'next' };

export function PinSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  return (
    <BottomSheet open={open} onClose={onClose} title={t.pin.title} description={t.pin.description}>
      {open && <PinForm onClose={onClose} />}
    </BottomSheet>
  );
}

function PinForm({ onClose }: { onClose: () => void }) {
  const t = useT();
  const change = useChangePin();
  const online = useOnline();
  const isAdmin = useCurrentUser()?.role === 'admin';
  const [values, setValues] = useState<Record<FieldName, string>>({ current: '', next: '', repeat: '' });
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const id = useId();

  function validate(): FormError | null {
    if (values.current === '') return { field: 'current', message: t.pin.currentRequired };
    if (!isValidPin(values.next, isAdmin ? 'admin' : 'user')) {
      return { field: 'next', message: isAdmin ? t.pin.adminNextInvalid : t.pin.nextInvalid };
    }
    if (values.next === values.current) return { field: 'next', message: t.pin.same };
    if (values.repeat !== values.next) return { field: 'repeat', message: t.pin.mismatch };
    return null;
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const invalid = validate();
    setError(invalid);
    if (invalid) return;
    change.mutate(
      { current_pin: values.current, new_pin: values.next },
      {
        onSuccess: () => {
          toast.success(t.pin.changed);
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
    { name: 'current', label: t.pin.current, autoComplete: 'current-password' },
    {
      name: 'next',
      label: t.pin.next,
      autoComplete: 'new-password',
      hint: isAdmin ? t.pin.adminNextHint : t.pin.nextHint,
    },
    { name: 'repeat', label: t.pin.repeat, autoComplete: 'new-password' },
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
              className={cn('input font-mono tracking-widest', fieldError && 'input-invalid')}
              type={visible ? 'text' : 'password'}
              inputMode={isAdmin ? 'text' : 'numeric'}
              autoComplete={autoComplete}
              maxLength={PIN_MAX}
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
        {visible ? t.pin.hide : t.pin.show}
      </button>

      {error && error.field === null && (
        <p role="alert" className="field-error">
          {error.message}
        </p>
      )}
      {!online && <p className="muted text-sm">{t.common.offlineHint}</p>}

      <button type="submit" className="btn btn-primary w-full" disabled={change.isPending || !online}>
        {change.isPending && <LoaderCircle className="size-5 animate-spin" aria-hidden />}
        {change.isPending ? t.pin.saving : t.pin.submit}
      </button>
    </form>
  );
}
