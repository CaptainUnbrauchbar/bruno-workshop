// The spools to slice for (slicing view): a tile per AMS slot and the external holder, each with its spool in its
// colour, its name and the grams left; an empty slot or one of unknown filament cannot be chosen. In a sheet on the
// phone, beside the model on the desktop.

import type { CSSProperties } from 'react';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';
import { formatNumber } from '../../lib/format';
import { isSliceable, type SpoolOption } from '../../lib/slicing';
import { slotLabel } from '../../lib/slots';

interface SpoolPickerProps {
  options: readonly SpoolOption[];
  selected: string | null;
  onSelect: (option: SpoolOption) => void;
  /** "As of 14:02 · current while the printer runs" when the slots are not the printer's now. */
  staleNote: string | null;
}

export function SpoolSwatchRing({ color, className }: { color: string | null; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('spool', !color && 'spool-empty', className)}
      style={color ? ({ '--c': color.slice(0, 7) } as CSSProperties) : undefined}
    />
  );
}

export function SpoolPicker({ options, selected, onSelect, staleNote }: SpoolPickerProps) {
  const t = useT();
  const s = t.slicing.spool;
  if (options.length === 0) return <p className="muted py-4 text-sm">{s.noSlots}</p>;
  return (
    <div>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={s.choose}>
        {options.map((option) => {
          const usable = isSliceable(option);
          const active = option.key === selected;
          const label = option.external ? s.external : slotLabel(option.slot, t);
          return (
            <button
              key={option.key}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={!usable}
              onClick={() => onSelect(option)}
              className={cn(
                'flex min-h-[76px] items-center gap-3 rounded-field border px-3 py-2 text-left transition',
                option.external && 'col-span-2',
                active
                  ? 'border-[1.5px] border-mark bg-accent-soft'
                  : 'border-line bg-surface hover:bg-raised',
                option.empty && 'border-dashed border-line-strong',
                !usable && 'cursor-not-allowed',
              )}
            >
              <SpoolSwatchRing color={option.colorHex} className="size-11" />
              <span className="min-w-0 flex-1">
                <span className={cn('figure block text-xs', active ? 'text-accent-ink' : 'text-muted')}>
                  {label}
                </span>
                <span className={cn('block truncate font-semibold', !usable && 'text-muted')}>
                  {option.empty ? s.empty : (option.name ?? s.unknown)}
                </span>
                {option.grams !== null && (
                  <span className="figure muted block text-xs">
                    {t.slots.grams(formatNumber(Math.round(option.grams)))}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
      {staleNote && <p className="figure muted mt-3 text-xs">{staleNote}</p>}
    </div>
  );
}
