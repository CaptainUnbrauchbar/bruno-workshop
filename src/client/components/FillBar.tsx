// Füllstand einer Filament-Spule in ihrer Farbe, mit Prozent und Restgewicht.

import { fillPercent, numberAttribute } from '../../shared/filament';
import { formatNumber } from '../../shared/format';
import type { Attributes } from '../../shared/schemas';
import { isValidHex } from '../lib/attributes';
import { cn } from '../lib/cn';

interface FillBarProps {
  quantity: number;
  attributes: Attributes;
  low?: boolean;
  size?: 'sm' | 'lg';
  className?: string;
}

export function FillBar({ quantity, attributes, low = false, size = 'sm', className }: FillBarProps) {
  const percent = fillPercent(quantity, numberAttribute(attributes, 'nenngewicht_g'));
  const hex = attributes.farbe_hex;
  const color = typeof hex === 'string' && isValidHex(hex) ? hex : undefined;
  const label =
    percent === null
      ? `${formatNumber(quantity)} g übrig`
      : `${formatNumber(Math.round(percent))} % (${formatNumber(quantity)} g) übrig`;

  return (
    <div className={cn('flex min-w-0 items-center gap-2', className)}>
      <div
        role="meter"
        aria-label="Füllstand"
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
        {percent === null ? `${formatNumber(quantity)} g` : `${formatNumber(Math.round(percent))} %`}
      </span>
    </div>
  );
}
