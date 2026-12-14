// An own colour for filament, put together with three sliders (hue, saturation, lightness) and a large preview.
// It replaces the system colour picker, which on Android first offers a palette and the sliders only behind it.

import { useId, type CSSProperties } from 'react';
import { useT } from '../../i18n';
import { hslToHex, sliderTracks, type Hsl } from '../../lib/inventory/colors';
import { BottomSheet } from '../BottomSheet';

interface ColorPickerSheetProps {
  /** The colour being put together; `null` = closed. */
  hsl: Hsl | null;
  onChange: (hsl: Hsl) => void;
  onApply: (hex: string) => void;
  onClose: () => void;
}

const SLIDERS = [
  { key: 'h', max: 360 },
  { key: 's', max: 100 },
  { key: 'l', max: 100 },
] as const;

export function ColorPickerSheet({ hsl, onChange, onApply, onClose }: ColorPickerSheetProps) {
  const t = useT();
  const id = useId();
  const hex = hsl ? hslToHex(hsl) : '';
  const tracks = hsl ? sliderTracks(hsl) : null;
  const names = { h: t.colors.hue, s: t.colors.saturation, l: t.colors.lightness };
  const shown = (key: keyof Hsl, value: number) =>
    key === 'h' ? t.colors.degrees(value) : t.colors.percent(value);

  return (
    <BottomSheet
      open={hsl !== null}
      onClose={onClose}
      title={t.colors.custom}
      footer={
        <>
          <button type="button" className="btn btn-secondary flex-1" onClick={onClose}>
            {t.common.cancel}
          </button>
          <button type="button" className="btn btn-primary flex-1" onClick={() => onApply(hex)}>
            {t.colors.apply}
          </button>
        </>
      }
    >
      {hsl && tracks && (
        <div className="space-y-2">
          <div className="mb-3 flex items-center gap-3">
            <span
              role="img"
              aria-label={t.colors.preview(hex)}
              className="h-16 flex-1 rounded-2xl ring-1 ring-black/15 ring-inset dark:ring-white/25"
              style={{ backgroundColor: hex }}
            />
            <span className="w-24 text-center font-mono text-lg" aria-hidden="true">
              {hex}
            </span>
          </div>
          {SLIDERS.map(({ key, max }) => {
            const value = Math.round(hsl[key]);
            return (
              <div key={key}>
                <div className="flex items-baseline justify-between">
                  <label htmlFor={`${id}-${key}`} className="label mb-0">
                    {names[key]}
                  </label>
                  <span className="muted text-sm tabular-nums">{shown(key, value)}</span>
                </div>
                <input
                  id={`${id}-${key}`}
                  type="range"
                  min={0}
                  max={max}
                  step={1}
                  value={value}
                  aria-valuetext={shown(key, value)}
                  onChange={(event) => onChange({ ...hsl, [key]: Number(event.target.value) })}
                  className="color-slider"
                  style={{ '--track': tracks[key] } as CSSProperties}
                />
              </div>
            );
          })}
        </div>
      )}
    </BottomSheet>
  );
}
