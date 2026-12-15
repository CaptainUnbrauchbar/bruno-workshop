// Setting the quantity exactly or changing it by an amount (number field with comma or point).

import { useId, useState, type FormEvent } from 'react';
import { parseNumber } from '../../../shared/inventory/format';
import type { Item } from '../../../shared/inventory/schemas';
import { applyDelta } from '../../../shared/inventory/stock';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';
import { formatQuantity, formatSigned, toInputString } from '../../lib/format';
import { BottomSheet } from '../BottomSheet';

type Mode = 'set' | 'delta';

interface QuantitySheetProps {
  item: Item;
  open: boolean;
  onClose: () => void;
  onSet: (target: number) => void;
  onAdjust: (delta: number) => void;
}

export function QuantitySheet({ item, open, onClose, onSet, onAdjust }: QuantitySheetProps) {
  const t = useT();
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={t.quantity.change}
      description={t.quantity.current(item.name, formatQuantity(item))}
    >
      <QuantityForm item={item} onClose={onClose} onSet={onSet} onAdjust={onAdjust} />
    </BottomSheet>
  );
}

function QuantityForm({ item, onClose, onSet, onAdjust }: Omit<QuantitySheetProps, 'open'>) {
  const t = useT();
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
          ? t.quantity.negative
          : t.quantity.changePreview(`${formatSigned(value - item.quantity)} ${item.unit}`);
    } else {
      canSubmit = value !== 0;
      preview = t.quantity.newPreview(
        formatQuantity({ quantity: applyDelta(item.quantity, value), unit: item.unit }),
      );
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
        aria-label={t.quantity.modeLabel}
        className="grid grid-cols-2 gap-0.5 rounded-[9px] bg-sunk p-[3px]"
      >
        {(
          [
            ['delta', t.quantity.modeDelta],
            ['set', t.quantity.modeSet],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={mode === m}
            onClick={() => switchMode(m)}
            className={cn(
              'btn btn-sm min-h-12 rounded-[7px]',
              mode === m
                ? 'bg-surface text-ink shadow-[0_1px_0_var(--line-strong)]'
                : 'text-stone-600 dark:text-stone-400',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div>
        <label htmlFor={inputId} className="label">
          {mode === 'set' ? t.quantity.newQuantity : t.quantity.deltaLabel}
        </label>
        <div className="relative">
          <input
            id={inputId}
            className={cn('input pr-14 text-xl font-semibold tabular-nums', invalid && 'input-invalid')}
            inputMode="decimal"
            enterKeyHint="done"
            autoComplete="off"
            data-autofocus
            placeholder={mode === 'set' ? '0' : t.quantity.deltaPlaceholder}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onFocus={(e) => e.target.select()}
          />
          <span className="muted pointer-events-none absolute inset-y-0 right-3 flex items-center">
            {item.unit}
          </span>
        </div>
        <p className={cn('mt-1.5 min-h-5 text-sm', invalid ? 'text-bad' : 'muted')}>
          {invalid ? t.quantity.invalidNumber : preview}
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
        {t.quantity.apply}
      </button>
    </form>
  );
}
