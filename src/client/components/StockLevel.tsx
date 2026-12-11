// Geschätzter Bestand: Anzeige (drei Balken + Wort) und Auswahl Wenig/Mittel/Viel.

import type { StockLevel } from '../../shared/schemas';
import { STOCK_LEVELS, STOCK_LEVEL_LABELS } from '../../shared/stock';
import { cn } from '../lib/cn';

const FILLED: Record<StockLevel, number> = { low: 1, medium: 2, high: 3 };

const ACTIVE_CLASSES: Record<StockLevel, string> = {
  low: 'bg-red-600 text-white hover:bg-red-500 dark:bg-red-600',
  medium: 'bg-amber-400 text-stone-950 hover:bg-amber-300',
  high: 'bg-emerald-700 text-white hover:bg-emerald-600 dark:bg-emerald-700',
};

const BAR_CLASSES: Record<StockLevel, string> = {
  low: 'bg-red-600 dark:bg-red-500',
  medium: 'bg-amber-500 dark:bg-amber-400',
  high: 'bg-emerald-600 dark:bg-emerald-500',
};

/** Kompakte Anzeige wie eine Akku-Leiste, z. B. ▮▮▯ „Mittel“. */
export function StockLevelGauge({ level, size = 'sm' }: { level: StockLevel; size?: 'sm' | 'lg' }) {
  return (
    <span
      className="inline-flex flex-col items-end gap-1"
      aria-label={`Bestand geschätzt: ${STOCK_LEVEL_LABELS[level]}`}
    >
      <span className="flex items-end gap-0.5" aria-hidden>
        {[1, 2, 3].map((n) => (
          <span
            key={n}
            className={cn(
              'rounded-sm',
              size === 'lg' ? 'w-2.5' : 'w-1.5',
              n <= FILLED[level] ? BAR_CLASSES[level] : 'bg-stone-300 dark:bg-stone-700',
            )}
            style={{ height: `${(size === 'lg' ? 0.6 : 0.45) + n * (size === 'lg' ? 0.35 : 0.25)}rem` }}
          />
        ))}
      </span>
      <span className={cn('font-semibold', size === 'lg' ? 'text-2xl' : 'text-sm')} aria-hidden>
        {STOCK_LEVEL_LABELS[level]}
      </span>
    </span>
  );
}

interface StockLevelButtonsProps {
  value: StockLevel | null;
  onChange: (level: StockLevel) => void;
  large?: boolean;
  label?: string;
  /** Grund, warum die Tasten gesperrt sind (z. B. offline). */
  disabledReason?: string;
}

/** Drei große Tasten – ein Tipp setzt die Stufe. */
export function StockLevelButtons({
  value,
  onChange,
  large = false,
  label = 'Bestand schätzen',
  disabledReason,
}: StockLevelButtonsProps) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-3 gap-2">
      {STOCK_LEVELS.map((level) => {
        const active = value === level;
        return (
          <button
            key={level}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(level)}
            disabled={disabledReason !== undefined}
            title={disabledReason}
            className={cn(
              'btn font-semibold',
              large && 'min-h-14',
              active ? ACTIVE_CLASSES[level] : 'btn-secondary',
            )}
          >
            {STOCK_LEVEL_LABELS[level]}
          </button>
        );
      })}
    </div>
  );
}
