// Filament-Spule wiegen: Bruttogewicht eingeben, Restgewicht und Füllstand erscheinen schon beim Tippen.

import { Link } from 'react-router';
import { useId, useState, type FormEvent } from 'react';
import { fillPercent, netWeight, numberAttribute } from '../../shared/filament';
import { formatNumber, formatQuantity, parseNumber } from '../../shared/format';
import type { Item } from '../../shared/schemas';
import { cn } from '../lib/cn';
import { BottomSheet } from './BottomSheet';
import { FillBar } from './FillBar';

interface WeighSheetProps {
  item: Item;
  open: boolean;
  onClose: () => void;
  onWeigh: (brutto: number) => void;
}

export function WeighSheet({ item, open, onClose, onWeigh }: WeighSheetProps) {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Spule wiegen"
      description={`${item.name} · aktuell ${formatQuantity(item)}`}
    >
      <WeighForm item={item} onClose={onClose} onWeigh={onWeigh} />
    </BottomSheet>
  );
}

function WeighForm({ item, onClose, onWeigh }: Omit<WeighSheetProps, 'open'>) {
  const [input, setInput] = useState('');
  const inputId = useId();
  const leer = numberAttribute(item.attributes, 'leergewicht_g');
  const nenn = numberAttribute(item.attributes, 'nenngewicht_g');

  if (leer === undefined) {
    return (
      <div className="space-y-4">
        <p className="rounded-xl bg-amber-100 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          Für diese Spule ist kein <strong>Leergewicht</strong> hinterlegt. Ohne Leergewicht lässt sich aus
          dem Bruttogewicht kein Restgewicht berechnen.
        </p>
        <Link to={`/item/${item.id}/edit`} className="btn btn-primary w-full" onClick={onClose}>
          Leergewicht eintragen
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
      <p className="muted text-sm">Lege die Spule samt Filament auf die Waage und trage das Gewicht ein.</p>
      <div>
        <label htmlFor={inputId} className="label">
          Bruttogewicht (Spule + Filament)
        </label>
        <div className="relative">
          <input
            id={inputId}
            className={cn('input pr-10 text-xl font-semibold tabular-nums', invalid && 'input-invalid')}
            inputMode="decimal"
            enterKeyHint="done"
            autoComplete="off"
            data-autofocus
            placeholder="z. B. 812"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <span className="muted pointer-events-none absolute inset-y-0 right-3 flex items-center">g</span>
        </div>
        {invalid && <p className="field-error">Bitte ein Gewicht in Gramm eingeben.</p>}
      </div>

      <dl className="grid grid-cols-2 gap-3 rounded-2xl bg-stone-100 p-3 text-sm dark:bg-stone-800">
        <div>
          <dt className="muted">Leergewicht Spule</dt>
          <dd className="font-semibold tabular-nums">{formatNumber(leer)} g</dd>
        </div>
        <div>
          <dt className="muted">Restgewicht</dt>
          <dd className="text-lg font-bold tabular-nums">{net === null ? '–' : `${formatNumber(net)} g`}</dd>
        </div>
        <div className="col-span-2">
          <dt className="sr-only">Füllstand</dt>
          <dd>
            <FillBar quantity={net ?? item.quantity} attributes={item.attributes} size="lg" />
            {percent === null && nenn === undefined && (
              <p className="muted mt-1 text-xs">Ohne Nenngewicht kein Füllstand in Prozent.</p>
            )}
          </dd>
        </div>
      </dl>

      <button type="submit" className="btn btn-primary w-full" disabled={brutto === null || invalid}>
        Speichern
      </button>
    </form>
  );
}
