// Estimated stock: display (three bars + word) and the choice Low/Medium/High.

import type { StockLevel } from '../../../shared/inventory/schemas';
import { STOCK_LEVELS } from '../../../shared/inventory/stock';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';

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

/** Compact display like a battery bar, for example ▮▮▯ “Medium”. */
export function StockLevelGauge({ level, size = 'sm' }: { level: StockLevel; size?: 'sm' | 'lg' }) {
  const t = useT();
  return (
    <span
      className="inline-flex flex-col items-end gap-1"
      aria-label={t.stock.gaugeLabel(t.stock.levels[level])}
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
        {t.stock.levels[level]}
      </span>
    </span>
  );
}

interface StockLevelButtonsProps {
  value: StockLevel | null;
  onChange: (level: StockLevel) => void;
  large?: boolean;
  label?: string;
  /** Reason why the buttons are disabled (offline, for example). */
  disabledReason?: string;
}

/** Three large buttons – one tap sets the level. */
export function StockLevelButtons({
  value,
  onChange,
  large = false,
  label,
  disabledReason,
}: StockLevelButtonsProps) {
  const t = useT();
  return (
    <div role="radiogroup" aria-label={label ?? t.stock.estimate} className="grid grid-cols-3 gap-2">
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
            {t.stock.levels[level]}
          </button>
        );
      })}
    </div>
  );
}
