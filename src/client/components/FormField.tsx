import { useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '../lib/cn';

interface FormFieldProps {
  label: ReactNode;
  error?: string;
  hint?: ReactNode;
  className?: string;
  children: (props: { id: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string }) => ReactNode;
}

/** Beschriftung, Eingabe und Fehlermeldung mit korrekten ARIA-Verknüpfungen. */
export function FormField({ label, error, hint, className, children }: FormFieldProps) {
  const id = useId();
  const messageId = `${id}-message`;
  return (
    <div className={className}>
      <label htmlFor={id} className="label">
        {label}
      </label>
      {children({
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': error || hint ? messageId : undefined,
      })}
      {error ? (
        <p id={messageId} className="field-error">
          {error}
        </p>
      ) : (
        hint && (
          <p id={messageId} className="muted mt-1 text-sm">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

interface UnitInputProps extends InputHTMLAttributes<HTMLInputElement> {
  unit?: string;
  invalid?: boolean;
}

/** Textfeld mit Einheit rechts (z. B. „mm“). Zahlen werden als Text geführt und erst beim Speichern geparst. */
export function UnitInput({ unit, invalid, className, ...props }: UnitInputProps) {
  return (
    <div className="relative">
      <input
        {...props}
        className={cn('input tabular-nums', unit && 'pr-12', invalid && 'input-invalid', className)}
      />
      {unit && (
        <span className="muted pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm">
          {unit}
        </span>
      )}
    </div>
  );
}

/** Vorschläge als antippbare Chips unter einem Eingabefeld (statt <datalist>, das am Handy hakelt). */
export function SuggestionChips({
  options,
  value,
  onPick,
  label,
}: {
  options: string[];
  value: string;
  onPick: (option: string) => void;
  label: string;
}) {
  if (options.length === 0) return null;
  return (
    <div
      className="scrollbar-none mt-2 -mr-4 flex gap-2 overflow-x-auto py-1 pr-4 lg:mr-0 lg:flex-wrap lg:overflow-visible lg:pr-0"
      role="group"
      aria-label={label}
    >
      {options.map((option) => (
        <button
          key={option}
          type="button"
          onClick={() => onPick(option)}
          aria-pressed={option.toLowerCase() === value.trim().toLowerCase()}
          className={cn('chip px-3', option.toLowerCase() === value.trim().toLowerCase() && 'chip-active')}
        >
          {option}
        </button>
      ))}
    </div>
  );
}
