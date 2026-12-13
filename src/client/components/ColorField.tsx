// Farbwahl für Filament: System-Farbwähler, Hex-Feld und Schnellfarben.

import { isValidHex } from '../lib/attributes';
import { cn } from '../lib/cn';
import { ColorSwatch } from './ColorSwatch';

export const QUICK_COLORS: { name: string; hex: string }[] = [
  { name: 'Schwarz', hex: '#1A1A1A' },
  { name: 'Weiß', hex: '#F5F5F5' },
  { name: 'Grau', hex: '#9E9E9E' },
  { name: 'Natur', hex: '#EFE6D2' },
  { name: 'Rot', hex: '#D32F2F' },
  { name: 'Orange', hex: '#F57C00' },
  { name: 'Gelb', hex: '#FBC02D' },
  { name: 'Grün', hex: '#388E3C' },
  { name: 'Blau', hex: '#1976D2' },
  { name: 'Lila', hex: '#7B1FA2' },
  { name: 'Braun', hex: '#6D4C41' },
];

interface ColorFieldProps {
  id: string;
  value: string;
  invalid?: boolean;
  onChange: (hex: string) => void;
  /** Schnellfarbe gewählt: Name mitliefern, damit das Formular `farbe_name` vorbelegen kann. */
  onPickNamed?: (name: string) => void;
  describedBy?: string;
}

export function ColorField({ id, value, invalid, onChange, onPickNamed, describedBy }: ColorFieldProps) {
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
            aria-label="Farbe auswählen"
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
      <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Schnellfarben">
        {QUICK_COLORS.map((color) => (
          <button
            key={color.hex}
            type="button"
            title={color.name}
            aria-label={color.name}
            aria-pressed={value.toUpperCase() === color.hex}
            onClick={() => {
              onChange(color.hex);
              onPickNamed?.(color.name);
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
