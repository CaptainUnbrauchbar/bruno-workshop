// Eigene PIN ändern (Mehr › Konto): aktuelle PIN bestätigen, neue zweimal eingeben. Aufbau wie der
// Passwort-Dialog der Inventar-App, aber bewusst mit PIN (einfach auf dem Handy).

import { Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { PIN_MAX, PIN_MIN } from '../../shared/jobs';
import { ApiError, errorMessage } from '../api/client';
import { useChangePin } from '../api/queries';
import { cn } from '../lib/cn';
import { OFFLINE_HINT, useOnline } from '../lib/online';
import { toast } from '../lib/toast';
import { BottomSheet } from './BottomSheet';

type FieldName = 'current' | 'next' | 'repeat';
type FormError = { field: FieldName | null; message: string };

// Feldnamen der API auf die Felder des Formulars.
const API_FIELDS: Record<string, FieldName> = { current_pin: 'current', new_pin: 'next' };

export function PinSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="PIN ändern"
      description="Gilt sofort. Alle anderen Geräte werden abgemeldet, dieses bleibt angemeldet."
    >
      {open && <PinForm onClose={onClose} />}
    </BottomSheet>
  );
}

function PinForm({ onClose }: { onClose: () => void }) {
  const change = useChangePin();
  const online = useOnline();
  const [values, setValues] = useState<Record<FieldName, string>>({ current: '', next: '', repeat: '' });
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const id = useId();

  function validate(): FormError | null {
    if (values.current === '') return { field: 'current', message: 'Bitte die aktuelle PIN eingeben.' };
    if (values.next.length < PIN_MIN || values.next.length > PIN_MAX || /\s/.test(values.next)) {
      return {
        field: 'next',
        message: `Die neue PIN braucht ${PIN_MIN}–${PIN_MAX} Zeichen ohne Leerzeichen.`,
      };
    }
    if (values.next === values.current) {
      return { field: 'next', message: 'Die neue PIN ist dieselbe wie die aktuelle.' };
    }
    if (values.repeat !== values.next) {
      return { field: 'repeat', message: 'Die beiden Eingaben stimmen nicht überein.' };
    }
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
          toast.success('PIN geändert. Andere Geräte sind jetzt abgemeldet.');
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
    { name: 'current', label: 'Aktuelle PIN', autoComplete: 'current-password' },
    {
      name: 'next',
      label: 'Neue PIN',
      autoComplete: 'new-password',
      hint: `${PIN_MIN}–${PIN_MAX} Zeichen. 6 Ziffern sind deutlich sicherer als 4 – und kein Geburtsdatum.`,
    },
    { name: 'repeat', label: 'Neue PIN wiederholen', autoComplete: 'new-password' },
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
              inputMode="numeric"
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
        {visible ? 'PINs verbergen' : 'PINs anzeigen'}
      </button>

      {error && error.field === null && (
        <p role="alert" className="field-error">
          {error.message}
        </p>
      )}
      {!online && <p className="muted text-sm">{OFFLINE_HINT}</p>}

      <button type="submit" className="btn btn-primary w-full" disabled={change.isPending || !online}>
        {change.isPending && <LoaderCircle className="size-5 animate-spin" aria-hidden />}
        {change.isPending ? 'Speichere …' : 'PIN ändern'}
      </button>
    </form>
  );
}
