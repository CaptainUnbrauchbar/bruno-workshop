// The controls over the layer preview (check step of the slicing view): a chip per feature group that the print has
// (walls, infill, supports) to show or hide it, the upright layer slider at the right edge, and the readout of the
// current layer with a step back and forth. No three.js: the 3D part is LayerPreview.tsx.

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useT } from '../../i18n';
import { BLP_GROUP_COLORS, type BlpGroup } from '../../lib/blp';
import { cn } from '../../lib/cn';
import { formatFixed, formatNumber } from '../../lib/format';

export interface LayerPreviewControlsProps {
  /** The groups the print has, in chip order. */
  groups: readonly BlpGroup[];
  /** The lines have the colours of their groups (not those of several filaments): the chips show them. */
  colored?: boolean;
  shown: ReadonlySet<BlpGroup>;
  onToggle: (group: BlpGroup) => void;
  /** The slider's value, 1 … `count`; at `count` the whole print shows. */
  layer: number;
  count: number;
  /** The top of the current layer, in mm. */
  zMm: number;
  onLayer: (layer: number) => void;
  /** Where the free part of the view starts and ends (px from the top and the bottom). */
  top: number;
  bottom: number;
}

export function LayerPreviewControls({
  groups,
  colored = true,
  shown,
  onToggle,
  layer,
  count,
  zMm,
  onLayer,
  top,
  bottom,
}: LayerPreviewControlsProps) {
  const t = useT();
  const p = t.slicing.preview;
  const all = layer >= count;
  const readout = all
    ? p.allLayers(formatNumber(count))
    : p.layer(formatNumber(layer), formatNumber(count), formatFixed(zMm, 2));
  return (
    <>
      {groups.length > 0 && (
        <div
          role="group"
          aria-label={p.groupsLabel}
          className="pointer-events-auto absolute left-4 flex flex-wrap gap-2 lg:left-6"
          style={{ top: top + 8 }}
        >
          {groups.map((group) => {
            const on = shown.has(group);
            return (
              <button
                key={group}
                type="button"
                className={cn('chip', !on && 'text-muted')}
                aria-pressed={on}
                onClick={() => onToggle(group)}
              >
                {colored && (
                  <span
                    aria-hidden
                    className={cn('h-[3px] w-3.5 rounded-full', !on && 'opacity-40')}
                    style={{ background: BLP_GROUP_COLORS[group] }}
                  />
                )}
                {p.groups[group]}
              </button>
            );
          })}
        </div>
      )}
      {count > 1 && (
        <input
          type="range"
          className="layer-slider pointer-events-auto absolute right-2"
          style={{ top: top + 64, bottom: bottom + 64 }}
          min={1}
          max={count}
          step={1}
          value={layer}
          aria-label={p.layerLabel}
          aria-valuetext={readout}
          onChange={(event) => onLayer(Number(event.target.value))}
        />
      )}
      <div
        className="pointer-events-auto absolute inset-x-0 flex items-center justify-center gap-2 px-4"
        style={{ bottom: bottom + 8 }}
      >
        <button
          type="button"
          className="btn btn-secondary btn-icon border-line"
          aria-label={p.previous}
          disabled={layer <= 1}
          onClick={() => onLayer(layer - 1)}
        >
          <ChevronLeft className="size-5" />
        </button>
        <output
          className="figure flex min-h-11 items-center rounded-control border border-line bg-surface px-4 text-[13px] text-ink-2"
          aria-live="polite"
        >
          {readout}
        </output>
        <button
          type="button"
          className="btn btn-secondary btn-icon border-line"
          aria-label={p.next}
          disabled={all}
          onClick={() => onLayer(layer + 1)}
        >
          <ChevronRight className="size-5" />
        </button>
      </div>
    </>
  );
}
