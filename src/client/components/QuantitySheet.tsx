// Menge exakt setzen oder um einen Betrag ändern (Zahlenfeld mit Komma oder Punkt).

import { useId, useState, type FormEvent } from 'react';
import { formatQuantity, formatSigned, parseNumber, toInputString } from '../../shared/format';
import type { Item } from '../../shared/schemas';
import { applyDelta } from '../../shared/stock';
import { cn } from '../lib/cn';
import { BottomSheet } from './BottomSheet';

type Mode = 'set' | 'delta';

interface QuantitySheetProps {
  item: Item;
  open: boolean;
  onClose: () => void;
  onSet: (target: number) => void;
  onAdjust: (delta: number) => void;
}

export function QuantitySheet({ item, open, onClose, onSet, onAdjust }: QuantitySheetProps) {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Menge ändern"
      description={`${item.name} · aktuell ${formatQuantity(item)}`}
    >
      <QuantityForm item={item} onClose={onClose} onSet={onSet} onAdjust={onAdjust} />
    </BottomSheet>
  );
}

function QuantityForm({ item, onClose, onSet, onAdjust }: Omit<QuantitySheetProps, 'open'>) {
  const [mode, setMode] = useState<Mode>('delta');
  const [input, setInput] = useState('');
  const inputId = useId();

  const value = parseNumber(input);
  const invalid = input.trim() !== '' && value === null;
  let preview: string | null = null;
  let canSubmit = false;
  if (value !== null) {
    if (mode === 'set') {
      canSubmit = value >= 0 && value !== item.quantity;
      preview =
        value < 0
          ? 'Die Menge kann nicht negativ sein.'
          : `Änderung: ${formatSigned(value - item.quantity)} ${item.unit}`;
    } else {
      canSubmit = value !== 0;
      preview = `Neu: ${formatQuantity({ quantity: applyDelta(item.quantity, value), unit: item.unit })}`;
    }
  }

  function switchMode(next: Mode) {
    setMode(next);
    setInput(next === 'set' ? toInputString(item.quantity) : '');
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (value === null || !canSubmit) return;
    if (mode === 'set') onSet(value);
    else onAdjust(value);
    onClose();
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div
        role="radiogroup"
        aria-label="Art der Änderung"
        className="grid grid-cols-2 gap-1 rounded-2xl bg-stone-100 p-1 dark:bg-stone-800"
      >
        {(
          [
            ['delta', '± ändern'],
            ['set', 'Menge setzen'],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={mode === m}
            onClick={() => switchMode(m)}
            className={cn(
              'btn btn-sm min-h-12 rounded-xl',
              mode === m ? 'bg-white shadow-sm dark:bg-stone-950' : 'text-stone-600 dark:text-stone-400',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div>
        <label htmlFor={inputId} className="label">
          {mode === 'set' ? 'Neue Menge' : 'Änderung (negativ = Entnahme)'}
        </label>
        <div className="relative">
          <input
            id={inputId}
            className={cn('input pr-14 text-xl font-semibold tabular-nums', invalid && 'input-invalid')}
            inputMode="decimal"
            enterKeyHint="done"
            autoComplete="off"
            data-autofocus
            placeholder={mode === 'set' ? '0' : 'z. B. -12 oder 25'}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onFocus={(e) => e.target.select()}
          />
          <span className="muted pointer-events-none absolute inset-y-0 right-3 flex items-center">
            {item.unit}
          </span>
        </div>
        <p className={cn('mt-1.5 min-h-5 text-sm', invalid ? 'text-red-700 dark:text-red-400' : 'muted')}>
          {invalid ? 'Bitte eine Zahl eingeben, z. B. 12 oder 1,5.' : preview}
        </p>
      </div>

      {mode === 'delta' && (
        <div className="grid grid-cols-4 gap-2">
          {[-10, -1, 1, 10].map((step) => (
            <button
              key={step}
              type="button"
              className="btn btn-secondary tabular-nums"
              onClick={() => setInput(toInputString((value ?? 0) + step))}
            >
              {formatSigned(step)}
            </button>
          ))}
        </div>
      )}

      <button type="submit" className="btn btn-primary w-full" disabled={!canSubmit}>
        Übernehmen
      </button>
    </form>
  );
}
