// Fill level of a filament spool (ink, red below the minimum), with the percentage and the weight left.

import { fillPercent, numberAttribute } from '../../../shared/inventory/filament';
import type { Attributes } from '../../../shared/inventory/schemas';
import { useT } from '../../i18n';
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
          'relative min-w-0 flex-1 overflow-hidden rounded-full bg-sunk',
          size === 'lg' ? 'h-2.5' : 'h-1.5',
        )}
      >
        {percent !== null && (
          <div
            className={cn('h-full rounded-full', low ? 'bg-bad' : 'bg-ink-2')}
            style={{ width: `${Math.max(percent, percent > 0 ? 3 : 0)}%` }}
          />
        )}
      </div>
      <span className={cn('figure shrink-0 text-[13px] font-semibold', low ? 'text-bad' : 'text-ink-2')}>
        {percentText === null ? `${grams} g` : t.fill.percent(percentText)}
      </span>
    </div>
  );
}
