// Colour choice for filament: the system colour picker, a hex field and quick colours.

import { useRef } from 'react';
import { Pipette } from 'lucide-react';
import { useT } from '../../i18n';
import { isValidHex } from '../../lib/inventory/attributes';
import { cn } from '../../lib/cn';
import { QUICK_COLORS, isCustomColor } from '../../lib/inventory/colors';
import { ColorSwatch } from './ColorSwatch';

interface ColorFieldProps {
  id: string;
  value: string;
  invalid?: boolean;
  onChange: (hex: string) => void;
  /** A quick colour was chosen: pass its name along, so that the form can pre-fill `farbe_name`. */
  onPickNamed?: (name: string) => void;
  describedBy?: string;
}

export function ColorField({ id, value, invalid, onChange, onPickNamed, describedBy }: ColorFieldProps) {
  const t = useT();
  const valid = isValidHex(value);
  const custom = isCustomColor(value);
  const pickerRef = useRef<HTMLInputElement>(null);
  return (
    <div>
      <div className="flex gap-2">
        <label className="relative flex size-12 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-xl border border-stone-300 dark:border-stone-700">
          <ColorSwatch color={valid ? value : undefined} className="size-8" />
          <input
            type="color"
            className="absolute inset-0 cursor-pointer opacity-0"
            value={valid ? value.toLowerCase() : '#000000'}
            onChange={(e) => onChange(e.target.value.toUpperCase())}
            aria-label={t.colors.pick}
          />
        </label>
        <input
          id={id}
          className={cn('input font-mono uppercase', invalid && 'input-invalid')}
          placeholder="#1A1A1A"
          autoComplete="off"
          spellCheck={false}
          maxLength={7}
          value={value}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onChange={(e) => {
            const raw = e.target.value.trim();
            onChange(raw === '' || raw.startsWith('#') ? raw : `#${raw}`);
          }}
        />
      </div>
      <div className="relative mt-2 flex flex-wrap gap-1.5" role="group" aria-label={t.colors.quick}>
        {QUICK_COLORS.map((color) => (
          <button
            key={color.hex}
            type="button"
            title={t.colors.names[color.name]}
            aria-label={t.colors.names[color.name]}
            aria-pressed={value.toUpperCase() === color.hex}
            onClick={() => {
              onChange(color.hex);
              onPickNamed?.(t.colors.names[color.name]);
            }}
            className={cn(
              'flex size-10 items-center justify-center rounded-full',
              value.toUpperCase() === color.hex && 'ring-2 ring-accent-500',
            )}
          >
            <ColorSwatch color={color.hex} className="size-7" />
          </button>
        ))}
        <button
          type="button"
          title={t.colors.custom}
          aria-label={t.colors.custom}
          aria-pressed={custom}
          onClick={() => pickerRef.current?.click()}
          className={cn(
            'relative flex size-10 items-center justify-center rounded-full',
            custom && 'ring-2 ring-accent-500',
          )}
        >
          <ColorSwatch color={custom ? value : undefined} className="size-7" />
          <Pipette
            aria-hidden="true"
            className={cn(
              'absolute size-4',
              custom ? 'text-white mix-blend-difference' : 'text-stone-700 dark:text-stone-200',
            )}
          />
        </button>
        <input
          ref={pickerRef}
          type="color"
          tabIndex={-1}
          aria-hidden="true"
          className="pointer-events-none absolute size-0 opacity-0"
          value={custom ? value.toLowerCase() : '#000000'}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
        />
      </div>
    </div>
  );
}
