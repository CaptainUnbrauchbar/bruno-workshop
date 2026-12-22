// The filament for slicing one's own request (slicing for users): a spool of the workshop's inventory with filament
// left, or only a material (the admin's pre-flight then picks a spool of it when releasing). The spools of
// `/api/filaments`, as the request form shows them; in a sheet on the phone, beside the model on the desktop.

import { MATERIALS } from '../../../shared/filaments';
import type { Spool } from '../../../shared/schemas';
import type { SlicingFilamentChoice } from '../../../shared/userSlicing';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';
import { formatNumber } from '../../lib/format';
import type { ColourFilament } from '../../lib/projectColours';
import { SpoolSwatchRing } from './SpoolPicker';

/** The materials a person can choose without a spool: the basic ones of the catalogue. */
export const PLAIN_MATERIALS = MATERIALS.filter((m) => m.basic).map((m) => m.key);

export function choiceKey(choice: SlicingFilamentChoice | null): string | null {
  if (!choice) return null;
  return choice.kind === 'spool' ? `spool:${choice.spool_id}` : `material:${choice.material}`;
}

/** What the dock and the check say about a choice: the spool's name, else the material. */
export function choiceLabel(choice: SlicingFilamentChoice | null, spools: readonly Spool[]): string | null {
  if (!choice) return null;
  if (choice.kind === 'material') return choice.material;
  const spool = spools.find((s) => s.id === choice.spool_id);
  return spool ? spoolName(spool) : null;
}

export function choiceColor(choice: SlicingFilamentChoice | null, spools: readonly Spool[]): string | null {
  if (!choice) return null;
  if (choice.kind === 'material') return choice.color_hex;
  return spools.find((s) => s.id === choice.spool_id)?.color_hex ?? null;
}

function spoolName(spool: Spool): string {
  return [spool.material, spool.color_name].filter(Boolean).join(' ') || spool.name;
}

/** The spools as filaments for the colours of a project; one without a material cannot be sliced for. */
export const spoolFilaments = (spools: readonly Spool[]): ColourFilament[] =>
  spools
    .filter((spool) => spool.material)
    .map((spool) => ({
      key: `spool ${spool.id}`,
      choice: { kind: 'spool', spool_id: spool.id },
      spoolId: spool.id,
      name: spoolName(spool),
      place: null,
      material: spool.material,
      color: spool.color_hex,
      grams: spool.remaining_g,
    }));

interface FilamentPickerProps {
  spools: readonly Spool[];
  value: SlicingFilamentChoice | null;
  onChange: (choice: SlicingFilamentChoice) => void;
}

export function FilamentPicker({ spools, value, onChange }: FilamentPickerProps) {
  const t = useT();
  const f = t.userSlicing.filament;
  const selected = choiceKey(value);
  const tile = (active: boolean) =>
    cn(
      'flex min-h-[64px] items-center gap-3 rounded-field border px-3 py-2 text-left transition',
      active ? 'border-[1.5px] border-mark bg-accent-soft' : 'border-line bg-surface hover:bg-raised',
    );
  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <h3 className="lbl">{f.spools}</h3>
        {spools.length === 0 ? (
          <p className="muted text-sm">{f.noSpools}</p>
        ) : (
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={f.spools}>
            {spools.map((spool) => {
              const active = selected === `spool:${spool.id}`;
              return (
                <button
                  key={spool.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={tile(active)}
                  onClick={() => onChange({ kind: 'spool', spool_id: spool.id })}
                >
                  <SpoolSwatchRing color={spool.color_hex} className="size-10" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold">{spoolName(spool)}</span>
                    <span className="figure muted block text-xs">
                      {f.left(formatNumber(spool.remaining_g))}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>
      <section className="space-y-2">
        <h3 className="lbl">{f.material}</h3>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={f.material}>
          {PLAIN_MATERIALS.map((material) => {
            const active = selected === `material:${material}`;
            return (
              <button
                key={material}
                type="button"
                role="radio"
                aria-checked={active}
                className={cn('chip', active && 'chip-active')}
                onClick={() => onChange({ kind: 'material', material, color_hex: null })}
              >
                {material}
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
