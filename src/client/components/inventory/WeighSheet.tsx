// Weighing a filament spool: enter the gross weight; the weight left and the fill level appear while typing.

import { Link } from 'react-router';
import { useId, useState, type FormEvent } from 'react';
import { fillPercent, netWeight, numberAttribute } from '../../../shared/inventory/filament';
import { parseNumber } from '../../../shared/inventory/format';
import type { Item } from '../../../shared/inventory/schemas';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';
import { formatNumber, formatQuantity } from '../../lib/format';
import { BottomSheet } from '../BottomSheet';
import { FillBar } from './FillBar';

interface WeighSheetProps {
  item: Item;
  open: boolean;
  onClose: () => void;
  onWeigh: (brutto: number) => void;
}

export function WeighSheet({ item, open, onClose, onWeigh }: WeighSheetProps) {
  const t = useT();
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={t.weigh.title}
      description={t.quantity.current(item.name, formatQuantity(item))}
    >
      <WeighForm item={item} onClose={onClose} onWeigh={onWeigh} />
    </BottomSheet>
  );
}

function WeighForm({ item, onClose, onWeigh }: Omit<WeighSheetProps, 'open'>) {
  const t = useT();
  const [input, setInput] = useState('');
  const inputId = useId();
  const leer = numberAttribute(item.attributes, 'leergewicht_g');
  const nenn = numberAttribute(item.attributes, 'nenngewicht_g');

  if (leer === undefined) {
    return (
      <div className="space-y-4">
        <p className="rounded-xl bg-amber-100 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          {t.weigh.noTare}
        </p>
        <Link to={`/item/${item.id}/edit`} className="btn btn-primary w-full" onClick={onClose}>
          {t.weigh.addTare}
        </Link>
      </div>
    );
  }

  const brutto = parseNumber(input);
  const invalid = input.trim() !== '' && (brutto === null || brutto < 0);
  const net = brutto !== null && brutto >= 0 ? netWeight(brutto, leer) : null;
  const percent = net !== null ? fillPercent(net, nenn) : null;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (brutto === null || brutto < 0) return;
    onWeigh(brutto);
    onClose();
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="muted text-sm">{t.weigh.intro}</p>
      <div>
        <label htmlFor={inputId} className="label">
          {t.weigh.grossLabel}
        </label>
        <div className="relative">
          <input
            id={inputId}
            className={cn('input pr-10 text-xl font-semibold tabular-nums', invalid && 'input-invalid')}
            inputMode="decimal"
            enterKeyHint="done"
            autoComplete="off"
            data-autofocus
            placeholder={t.weigh.grossPlaceholder}
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <span className="muted pointer-events-none absolute inset-y-0 right-3 flex items-center">g</span>
        </div>
        {invalid && <p className="field-error">{t.weigh.invalidWeight}</p>}
      </div>

      <dl className="grid grid-cols-2 gap-3 rounded-2xl bg-stone-100 p-3 text-sm dark:bg-stone-800">
        <div>
          <dt className="muted">{t.weigh.tare}</dt>
          <dd className="font-semibold tabular-nums">{formatNumber(leer)} g</dd>
        </div>
        <div>
          <dt className="muted">{t.weigh.net}</dt>
          <dd className="text-lg font-bold tabular-nums">{net === null ? '–' : `${formatNumber(net)} g`}</dd>
        </div>
        <div className="col-span-2">
          <dt className="sr-only">{t.fill.label}</dt>
          <dd>
            <FillBar quantity={net ?? item.quantity} attributes={item.attributes} size="lg" />
            {percent === null && nenn === undefined && (
              <p className="muted mt-1 text-xs">{t.weigh.noNominal}</p>
            )}
          </dd>
        </div>
      </dl>

      <button type="submit" className="btn btn-primary w-full" disabled={brutto === null || invalid}>
        {t.common.save}
      </button>
    </form>
  );
}
