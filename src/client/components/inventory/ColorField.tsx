// Colour choice for filament: a hex field, quick colours and an own colour put together with sliders
// (ColorPickerSheet), which the swatch and the pipette circle open.

import { useState } from 'react';
import { Pipette } from 'lucide-react';
import { useT } from '../../i18n';
import { isValidHex } from '../../lib/inventory/attributes';
import { cn } from '../../lib/cn';
import { DEFAULT_HSL, QUICK_COLORS, hexToHsl, isCustomColor, type Hsl } from '../../lib/inventory/colors';
import { ColorPickerSheet } from './ColorPickerSheet';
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
  // The colour in the slider sheet while it is open. The swatch starts from the current value; the own-colour
  // circle from the own colour, or else from a medium blue: on black, white or grey (no saturation) the hue
  // slider would seem to do nothing.
  const [draft, setDraft] = useState<Hsl | null>(null);
  return (
    <div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setDraft(hexToHsl(value))}
          aria-label={t.colors.pick}
          className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-stone-300 dark:border-stone-700"
        >
          <ColorSwatch color={valid ? value : undefined} className="size-8" />
        </button>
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
        <button
          type="button"
          title={t.colors.custom}
          aria-label={t.colors.custom}
          aria-pressed={custom}
          onClick={() => setDraft(custom ? hexToHsl(value) : { ...DEFAULT_HSL })}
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
      </div>
      <ColorPickerSheet
        hsl={draft}
        onChange={setDraft}
        onClose={() => setDraft(null)}
        onApply={(hex) => {
          onChange(hex);
          setDraft(null);
        }}
      />
    </div>
  );
}
