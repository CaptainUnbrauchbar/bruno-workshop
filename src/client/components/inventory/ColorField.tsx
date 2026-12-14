// Colour choice for filament: the system colour picker, a hex field and quick colours.

import { useT, type Messages } from '../../i18n';
import { isValidHex } from '../../lib/inventory/attributes';
import { cn } from '../../lib/cn';
import { ColorSwatch } from './ColorSwatch';

// Names in the active language: a quick colour pre-fills `farbe_name`, which then appears in the filament name.
const QUICK_COLORS: { name: keyof Messages['colors']['names']; hex: string }[] = [
  { name: 'black', hex: '#1A1A1A' },
  { name: 'white', hex: '#F5F5F5' },
  { name: 'grey', hex: '#9E9E9E' },
  { name: 'natural', hex: '#EFE6D2' },
  { name: 'red', hex: '#D32F2F' },
  { name: 'orange', hex: '#F57C00' },
  { name: 'yellow', hex: '#FBC02D' },
  { name: 'green', hex: '#388E3C' },
  { name: 'blue', hex: '#1976D2' },
  { name: 'purple', hex: '#7B1FA2' },
  { name: 'brown', hex: '#6D4C41' },
];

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
      <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label={t.colors.quick}>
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
      </div>
    </div>
  );
}
