import { Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';

interface SearchBarProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

export function SearchBar({ value: urlValue, onChange: onUrlChange, placeholder, label }: SearchBarProps) {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);

  // Eigener Zustand fürs Eingabefeld: Die URL wird per Router-Navigation (Transition) verzögert aktualisiert;
  // hinge das Feld direkt daran, gingen beim schnellen Tippen Zeichen verloren.
  const [value, setValue] = useState(urlValue);
  const lastSent = useRef(urlValue);
  useEffect(() => {
    // Änderungen von außen übernehmen (Filter zurücksetzen, Zurück-Navigation).
    if (urlValue !== lastSent.current) {
      lastSent.current = urlValue;
      setValue(urlValue);
    }
  }, [urlValue]);
  const onChange = (next: string) => {
    setValue(next);
    lastSent.current = next;
    onUrlChange(next);
  };

  // Taste „/“ fokussiert die Suche (Desktop).
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target) || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="relative">
      <Search
        className="muted pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2"
        aria-hidden
      />
      <input
        ref={inputRef}
        type="search"
        className="input rounded-2xl pr-12 pl-11"
        placeholder={placeholder ?? t.common.search}
        aria-label={label ?? t.app.searchJobs}
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            if (value) onChange('');
            else e.currentTarget.blur();
          }
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      {value ? (
        <button
          type="button"
          className="btn btn-ghost btn-icon absolute top-0 right-0 rounded-2xl"
          onClick={() => {
            onChange('');
            inputRef.current?.focus();
          }}
          aria-label={t.common.clearSearch}
        >
          <X className="size-5" />
        </button>
      ) : (
        <kbd className="muted pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 rounded-md border border-stone-300 px-1.5 text-xs lg:block dark:border-stone-700">
          /
        </kbd>
      )}
    </div>
  );
}
