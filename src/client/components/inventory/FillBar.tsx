// Fill level of a filament spool in its colour, with the percentage and the weight left.

import { fillPercent, numberAttribute } from '../../../shared/inventory/filament';
import type { Attributes } from '../../../shared/inventory/schemas';
import { useT } from '../../i18n';
import { isValidHex } from '../../lib/inventory/attributes';
import { cn } from '../../lib/cn';
import { formatNumber } from '../../lib/format';

interface FillBarProps {
  quantity: number;
  attributes: Attributes;
  low?: boolean;
  size?: 'sm' | 'lg';
  className?: string;
}

export function FillBar({ quantity, attributes, low = false, size = 'sm', className }: FillBarProps) {
  const t = useT();
  const percent = fillPercent(quantity, numberAttribute(attributes, 'nenngewicht_g'));
  const hex = attributes.farbe_hex;
  const color = typeof hex === 'string' && isValidHex(hex) ? hex : undefined;
  const grams = formatNumber(quantity);
  const percentText = percent === null ? null : formatNumber(Math.round(percent));
  const label = percentText === null ? t.fill.left(grams) : t.fill.leftPercent(percentText, grams);

  return (
    <div className={cn('flex min-w-0 items-center gap-2', className)}>
      <div
        role="meter"
        aria-label={t.fill.label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent === null ? undefined : Math.round(percent)}
        aria-valuetext={label}
        className={cn(
          'relative min-w-0 flex-1 overflow-hidden rounded-full bg-stone-200 ring-1 ring-black/5 ring-inset dark:bg-stone-700 dark:ring-white/10',
          size === 'lg' ? 'h-4' : 'h-3',
        )}
      >
        {percent !== null && (
          <div
            className={cn(
              'h-full rounded-full ring-1 ring-black/15 ring-inset dark:ring-white/30',
              !color && 'bg-accent-400',
            )}
            style={{ width: `${Math.max(percent, percent > 0 ? 3 : 0)}%`, backgroundColor: color }}
          />
        )}
      </div>
      <span
        className={cn(
          'shrink-0 text-sm font-semibold tabular-nums',
          low ? 'text-red-700 dark:text-red-400' : 'text-stone-700 dark:text-stone-300',
        )}
      >
        {percentText === null ? `${grams} g` : t.fill.percent(percentText)}
      </span>
    </div>
  );
}
