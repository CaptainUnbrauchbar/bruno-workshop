// What a 3D request costs in each material: the same part side by side, so that it is plain how the material
// changes the price (design “Konsole”: the comparison stands right above the submit button, the estimate of the
// chosen material next to it). A tap on a row chooses that material. Prices: the chosen spool, the median of the
// spools in stock, or the typical market price (lib/filament.ts).

import { densityOf, formatEuro, formatGramRange } from '../../shared/filaments';
import { useFilaments } from '../api/queries';
import { getLanguage, useT } from '../i18n';
import { cn } from '../lib/cn';
import {
  CATALOG_OPTIONS,
  densityForOption,
  estimateJob,
  matchOption,
  materialLabel,
  priceForOption,
  priceOf,
  stockMaterials,
  type JobEstimate,
  type MaterialOption,
  type PriceInfo,
} from '../lib/filament';
import type { FilamentValue } from './FilamentSelector';

interface CostRow {
  option: MaterialOption;
  label: string;
  /** Middle of the estimate for the whole request; without a model the price of 10 g. */
  cost: number;
}

export interface CostView {
  rows: CostRow[];
  /** The row of the current choice; `null` when the choice is not in the list. */
  current: CostRow | null;
  /** Name of the chosen material (from the spool, if one is chosen). */
  material: string | null;
  /** Estimate for the current choice – with a chosen spool from its own price; `null` without a model. */
  estimate: JobEstimate | null;
  price: PriceInfo | null;
  /** The volume of a model is known: costs are for the whole request, not for 10 g. */
  fromModel: boolean;
}

const middle = (range: { min: number; max: number }) => (range.min + range.max) / 2;

export function useCostView(value: FilamentValue, volumeCm3: number | null, quantity: number): CostView {
  const t = useT();
  const { data: overview } = useFilaments();
  const spools = overview?.spools ?? [];
  // The same materials as the buttons of the filament choice.
  const options = !overview ? [] : overview.connected ? stockMaterials(spools) : CATALOG_OPTIONS;
  const spool = spools.find((s) => s.id === value.spool_id) ?? null;

  const rows = options.flatMap((option): CostRow[] => {
    const price = priceForOption(option, spools);
    if (!price) return [];
    const cost =
      volumeCm3 !== null
        ? middle(
            estimateJob(volumeCm3, quantity, densityForOption(option), price.eurPerKg).cost ?? {
              min: 0,
              max: 0,
            },
          )
        : price.eurPerKg / 100;
    return [{ option, label: materialLabel(option, t.materials), cost }];
  });
  const chosen = matchOption(options, spool?.material ?? value.material);
  const current = rows.find((row) => row.option === chosen) ?? null;

  const price = spool
    ? priceOf(spools, spool, value.material)
    : current
      ? priceForOption(current.option, spools)
      : null;
  const density = spool
    ? densityOf(spool.material ?? value.material)
    : current
      ? densityForOption(current.option)
      : null;
  const estimate =
    volumeCm3 !== null && price && density !== null
      ? estimateJob(volumeCm3, quantity, density, price.eurPerKg)
      : null;

  return {
    rows,
    current,
    material: current?.label ?? (spool?.material || null),
    estimate,
    price,
    fromModel: volumeCm3 !== null,
  };
}

/** The rows of the comparison; nothing with fewer than two materials that have a price. */
export function CostComparison({
  view,
  quantity,
  onPick,
}: {
  view: CostView;
  quantity: number;
  onPick: (material: string) => void;
}) {
  const t = useT();
  const lang = getLanguage();
  if (view.rows.length < 2) return null;
  const max = Math.max(...view.rows.map((row) => row.cost));
  const weight = view.estimate ?? null;

  return (
    <div className="space-y-2.5">
      <p className="lbl">
        {view.fromModel
          ? weight
            ? t.cost.weight(formatGramRange(weight.grams))
            : t.cost.forRequest(quantity)
          : t.cost.per10g}
      </p>
      <div role="radiogroup" aria-label={t.cost.title} className="flex flex-col gap-2">
        {view.rows.map((row) => {
          const active = row === view.current;
          return (
            <button
              key={row.option.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onPick(row.option.value)}
              className={cn(
                'grid min-h-11 grid-cols-[minmax(4.5rem,auto)_minmax(0,1fr)_4.75rem] items-center gap-2.5 rounded-lg border text-left text-sm transition-colors',
                active
                  ? 'border-[1.5px] border-mark bg-accent-soft px-[11.5px] font-semibold'
                  : 'border-line px-3 font-medium hover:bg-raised',
              )}
            >
              <span className="truncate">{row.label}</span>
              <span className="layer-bar h-2" aria-hidden>
                <i
                  style={{
                    width: `${Math.max(4, Math.round((row.cost / max) * 100))}%`,
                    ...(active ? {} : { background: 'var(--muted)' }),
                  }}
                />
              </span>
              <span className="figure text-right">{formatEuro(row.cost, lang)}</span>
            </button>
          );
        })}
      </div>
      <p className="muted text-xs">
        {view.fromModel ? t.cost.fromModel(quantity) : t.cost.noModel} {t.cost.sources}
      </p>
    </div>
  );
}

/** Next to the submit button: the estimate for the chosen material and what lies ahead in the queue. */
export function CostSummary({ view, waiting }: { view: CostView | null; waiting: number | null }) {
  const t = useT();
  const lang = getLanguage();
  const value = view?.estimate?.cost
    ? t.filament.approx(formatEuro(middle(view.estimate.cost), lang))
    : view?.price && !view.fromModel
      ? t.cost.per10gValue(formatEuro(view.price.eurPerKg / 100, lang))
      : null;
  const facts = [view?.material, waiting !== null ? t.cost.waiting(waiting) : null].filter(Boolean);
  if (!value && facts.length === 0) return null;
  return (
    <div className="min-w-0 flex-1" aria-live="polite">
      {value && <p className="figure truncate text-lg leading-tight font-semibold">{value}</p>}
      {facts.length > 0 && <p className="lbl mt-1 truncate">{facts.join(' · ')}</p>}
    </div>
  );
}
