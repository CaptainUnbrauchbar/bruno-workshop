// Input field with a list of choices (manufacturers, for example): tap a suggestion or type freely.
// Our own implementation instead of <datalist>, which opens unreliably on a phone.

import { ChevronDown } from 'lucide-react';
import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';

interface ComboboxProps {
  id: string;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
  /** Label of the list for screen readers, for example “Manufacturer”. */
  label: string;
  invalid?: boolean;
  placeholder?: string;
  describedBy?: string;
}

/** Matches for the input; on an exact match all of them, so that one can switch to another value. */
function filterOptions(options: readonly string[], value: string): string[] {
  const needle = value.trim().toLowerCase();
  if (needle === '' || options.some((o) => o.toLowerCase() === needle)) return [...options];
  return options.filter((o) => o.toLowerCase().includes(needle));
}

export function Combobox({
  id,
  value,
  options,
  onChange,
  label,
  invalid,
  placeholder,
  describedBy,
}: ComboboxProps) {
  const t = useT();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const matches = useMemo(() => filterOptions(options, value), [options, value]);
  const expanded = open && matches.length > 0;

  function pick(option: string) {
    onChange(option);
    setOpen(false);
    setActive(-1);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!expanded) {
        setOpen(true);
        setActive(0);
        return;
      }
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i + step + matches.length) % matches.length);
    } else if (e.key === 'Enter' && expanded && active >= 0) {
      // Take over the choice instead of submitting the form.
      e.preventDefault();
      const option = matches[active];
      if (option !== undefined) pick(option);
    } else if (e.key === 'Escape' && expanded) {
      e.preventDefault();
      setOpen(false);
    }
  }

  return (
    <div className="relative">
      <input
        id={id}
        role="combobox"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className={cn('input pr-12', invalid && 'input-invalid')}
        autoComplete="off"
        placeholder={placeholder}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label={t.combobox.toggleList(label, expanded)}
        className="muted absolute inset-y-0 right-0 flex w-12 items-center justify-center"
        // Keep the focus in the input field, otherwise onBlur closes the list again at once.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          setOpen((o) => !o);
          document.getElementById(id)?.focus();
        }}
      >
        <ChevronDown className={cn('size-5 transition-transform', expanded && 'rotate-180')} aria-hidden />
      </button>
      {expanded && (
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          className="card absolute inset-x-0 top-full z-30 mt-1 max-h-64 overflow-y-auto py-1 shadow-lg"
        >
          {matches.map((option, i) => {
            const selected = option.toLowerCase() === value.trim().toLowerCase();
            return (
              <li
                key={option}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={selected}
                className={cn(
                  'flex min-h-12 cursor-pointer items-center px-4',
                  i === active && 'bg-stone-100 dark:bg-stone-800',
                  selected && 'font-semibold text-accent-700 dark:text-accent-400',
                )}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(option)}
              >
                {option}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
