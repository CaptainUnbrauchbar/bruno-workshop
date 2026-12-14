// Filament choice in the job form. Materials as buttons – with filament in the inventory only what is in stock
// (also blends such as PC-ABS, or unknown ones) – with pros and cons and a cost estimate, below that the colour
// with the colours in stock as suggestions. Whoever wants a particular spool chooses “Choose an existing filament
// spool”: then the list of all spools appears, and material and colour follow from the chosen spool.

import {
  ChevronDown,
  CircleAlert,
  CircleHelp,
  Coins,
  Disc3,
  Pencil,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { densityOf, formatEuro, formatEuroRange, formatGramRange, variantPros } from '../../shared/filaments';
import { COLOR_ANY, MATERIAL_ANY, MATERIAL_UNDECIDED } from '../../shared/jobs';
import type { Spool } from '../../shared/schemas';
import { useFilaments } from '../api/queries';
import { adminName } from '../lib/appConfig';
import { getLanguage, useT } from '../i18n';
import { cn } from '../lib/cn';
import {
  CATALOG_OPTIONS,
  densityForOption,
  estimateJob,
  groupSpools,
  matchOption,
  materialLabel,
  priceForOption,
  priceOf,
  spoolLabel,
  spoolOptionLabel,
  stockColors,
  stockMaterials,
  type ColorOption,
  type JobEstimate,
  type MaterialOption,
  type PriceInfo,
} from '../lib/filament';

export interface FilamentValue {
  material: string;
  color: string;
  color_hex: string;
  spool_id: number | null;
}

interface FilamentSelectorProps {
  value: FilamentValue;
  onChange: (patch: Partial<FilamentValue>) => void;
  /** Sum of the model volumes (cm³) for the estimate; `null` without a model that can be evaluated. */
  volumeCm3: number | null;
  quantity: number;
}

// As the input fields (jobFields in schemas.ts)
const MAX_TEXT = 50;
// “Doesn't matter” as a colour; stored as a code, shown translated.
const ANY_COLOR: ColorOption = { name: COLOR_ANY, hex: null };

export function Swatch({ hex, className }: { hex: string | null; className?: string }) {
  return (
    <span
      className={cn(
        'inline-block size-6 shrink-0 rounded-full ring-1 ring-black/15 dark:ring-white/20',
        !hex && 'bg-[conic-gradient(#ef4444,#f59e0b,#22c55e,#3b82f6,#a855f7,#ef4444)]',
        className,
      )}
      style={hex ? { backgroundColor: hex } : undefined}
      aria-hidden
    />
  );
}

/** Cost estimate: from the model volume, otherwise the price per 10 g. */
function CostBox({
  price,
  estimate,
  quantity,
}: {
  price: PriceInfo | null;
  estimate: JobEstimate | null;
  quantity: number;
}) {
  const t = useT();
  if (!price && !estimate) return null;
  const lang = getLanguage();
  const forQuantity = quantity > 1 ? t.filament.forQuantity(quantity) : '';
  return (
    <div className="flex gap-2 rounded-xl bg-stone-100 p-3 text-sm dark:bg-stone-800/70">
      <Coins className="mt-0.5 size-4 shrink-0 text-accent-600 dark:text-accent-400" aria-hidden />
      <div>
        {estimate ? (
          <p>
            <span className="font-semibold">
              {t.filament.approx(
                formatGramRange(estimate.grams) +
                  (estimate.cost ? ` · ${formatEuroRange(estimate.cost, lang)}` : ''),
              )}
            </span>
            {forQuantity}
          </p>
        ) : (
          price && (
            <p>
              <span className="font-semibold">
                {t.filament.per10g(formatEuro(price.eurPerKg / 100, lang))}
              </span>
              {t.filament.smallPart}
            </p>
          )
        )}
        <p className="muted text-xs">
          {price
            ? t.filament.perKg(formatEuro(price.eurPerKg, lang), t.filament.priceSource[price.source])
            : t.filament.noPrice}
          {estimate ? t.filament.estimated : t.filament.betterEstimate}
        </p>
      </div>
    </div>
  );
}

export function FilamentSelector({ value, onChange, volumeCm3, quantity }: FilamentSelectorProps) {
  const t = useT();
  const { data: overview } = useFilaments();
  const loaded = overview !== undefined;
  const inStock = overview?.connected === true;
  const spools = overview?.spools ?? [];
  const selectId = useId();
  const colorId = useId();

  // With filament in the inventory only materials in stock, otherwise the whole catalogue; none while loading.
  const options = !loaded ? [] : inStock ? stockMaterials(spools) : CATALOG_OPTIONS;
  const selected = spools.find((s) => s.id === value.spool_id) ?? null;
  // The saved spool is not (or no longer) in stock: material and colour stay as a wish.
  const missing = value.spool_id !== null && !selected && inStock;
  // While the inventory loads or cannot be reached, the saved spool still applies.
  const spoolMode = value.spool_id !== null && !missing;

  const [editing, setEditing] = useState(false);
  const [picking, setPicking] = useState(false);
  const pickingSpool = spoolMode || picking;

  const materialKey = value.material.trim().toLowerCase();
  const isAny = materialKey === MATERIAL_ANY;
  const isUndecided = materialKey === MATERIAL_UNDECIDED;
  const option = pickingSpool ? null : matchOption(options, value.material);
  const custom = loaded && !pickingSpool && materialKey !== '' && !option && !isAny && !isUndecided;
  const otherActive = !pickingSpool && (editing || custom);
  const optionActive = (o: MaterialOption) => !editing && option === o;

  // Leaving the spool mode: the colour belonged to the spool and no longer fits.
  const leaveSpool = (): Partial<FilamentValue> => (spoolMode ? { color: '' } : {});

  function pickMaterial(material: string) {
    setEditing(false);
    setPicking(false);
    onChange({ material, spool_id: null, color_hex: '', ...leaveSpool() });
  }

  function startPicking() {
    if (pickingSpool) return;
    setEditing(false);
    setPicking(true);
    // Material and colour come from the spool; until then send nothing invisible along.
    onChange({ material: '', color: '', spool_id: null, color_hex: '' });
  }

  function pickSpool(id: string) {
    const spool = spools.find((s) => String(s.id) === id);
    if (!spool) return;
    setPicking(true);
    onChange({
      spool_id: spool.id,
      material: (spool.material ?? '').slice(0, MAX_TEXT),
      color: spoolLabel(spool).slice(0, MAX_TEXT),
      color_hex: spool.color_hex ?? '',
    });
  }

  let price: PriceInfo | null = null;
  let estimate: JobEstimate | null = null;
  if (spoolMode) {
    price = priceOf(spools, selected, value.material);
    if (volumeCm3 !== null) {
      estimate = estimateJob(
        volumeCm3,
        quantity,
        densityOf(selected?.material ?? value.material),
        price?.eurPerKg ?? null,
      );
    }
  } else if (option && !editing) {
    price = priceForOption(option, spools);
    if (volumeCm3 !== null) {
      estimate = estimateJob(volumeCm3, quantity, densityForOption(option), price?.eurPerKg ?? null);
    }
  }

  const colors: (ColorOption | string)[] = !loaded
    ? []
    : inStock
      ? [...stockColors(spools, option && !editing ? option : null), ANY_COLOR]
      : [...t.filament.colorSuggestions, ANY_COLOR];
  // Show codes such as “any” translated; whoever types the translated word stores the code again.
  const shownColor = value.color === COLOR_ANY ? t.filament.anyColor : value.color;
  const toColor = (text: string) =>
    text.trim().toLowerCase() === t.filament.anyColor.toLowerCase() ? COLOR_ANY : text;

  return (
    <div className="space-y-4">
      <div>
        <p className="label">{t.filament.materialLabel}</p>
        <div role="radiogroup" aria-label={t.filament.material} className="flex flex-wrap gap-2">
          <button
            type="button"
            role="radio"
            aria-checked={isUndecided && !editing && !pickingSpool}
            className={cn('chip', isUndecided && !editing && !pickingSpool && 'chip-active')}
            onClick={() => pickMaterial(MATERIAL_UNDECIDED)}
          >
            <CircleHelp className="size-3.5" aria-hidden />
            {t.filament.undecided}
          </button>
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={optionActive(o)}
              className={cn('chip', optionActive(o) && 'chip-active')}
              onClick={() => pickMaterial(o.value)}
            >
              {materialLabel(o, t.materials)}
            </button>
          ))}
          <button
            type="button"
            role="radio"
            aria-checked={isAny && !editing && !pickingSpool}
            className={cn('chip', isAny && !editing && !pickingSpool && 'chip-active')}
            onClick={() => pickMaterial(MATERIAL_ANY)}
          >
            {t.filament.any}
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={otherActive}
            className={cn('chip', otherActive && 'chip-active')}
            onClick={() => {
              setEditing(true);
              setPicking(false);
              if (option || isAny || isUndecided || spoolMode)
                onChange({ material: '', spool_id: null, color_hex: '', ...leaveSpool() });
            }}
          >
            <Pencil className="size-3.5" aria-hidden />
            {t.filament.other}
          </button>
          {(spools.length > 0 || spoolMode) && (
            <button
              type="button"
              role="radio"
              aria-checked={pickingSpool}
              className={cn('chip', pickingSpool && 'chip-active')}
              onClick={startPicking}
            >
              <Disc3 className="size-3.5" aria-hidden />
              {t.filament.pickSpool}
            </button>
          )}
        </div>
        {otherActive && (
          <input
            className="input mt-2"
            maxLength={MAX_TEXT}
            placeholder={t.filament.otherPlaceholder}
            aria-label={t.filament.otherLabel}
            value={value.material}
            onChange={(e) => onChange({ material: e.target.value, spool_id: null, color_hex: '' })}
          />
        )}
        {isUndecided && !editing && !pickingSpool && (
          <p className="muted mt-2 text-sm" aria-live="polite">
            {t.filament.undecidedHint(adminName())}
          </p>
        )}
        {missing && !picking && (
          <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">{t.filament.missing}</p>
        )}
        {overview && !overview.connected && overview.error && (
          <p className="muted mt-2 flex items-center gap-1.5 text-xs">
            <CircleAlert className="size-3.5 shrink-0" aria-hidden />
            {t.filament.stockUnavailable(overview.error)}
          </p>
        )}
      </div>

      {pickingSpool ? (
        <>
          {spools.length > 0 && (
            <div>
              <label htmlFor={selectId} className="label">
                {t.filament.spool}
              </label>
              <div className="relative">
                <select
                  id={selectId}
                  className="input appearance-none pr-10"
                  value={selected ? String(selected.id) : ''}
                  onChange={(e) => pickSpool(e.target.value)}
                >
                  <option value="" disabled>
                    {t.filament.chooseSpool}
                  </option>
                  {groupSpools(spools).map((group) => (
                    <optgroup key={group.material ?? ''} label={group.material ?? t.filament.noMaterial}>
                      {group.spools.map((spool) => (
                        <option key={spool.id} value={spool.id}>
                          {spoolOptionLabel(spool)}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <ChevronDown
                  className="muted pointer-events-none absolute top-1/2 right-3 size-5 -translate-y-1/2"
                  aria-hidden
                />
              </div>
            </div>
          )}
          {spoolMode && (
            <SpoolSummary
              value={value}
              spool={selected}
              cost={<CostBox price={price} estimate={estimate} quantity={quantity} />}
            />
          )}
        </>
      ) : (
        <>
          {option && !editing && (
            <MaterialCard option={option}>
              <CostBox price={price} estimate={estimate} quantity={quantity} />
            </MaterialCard>
          )}

          <div>
            <label className="label" htmlFor={colorId}>
              {t.filament.colorLabel}
            </label>
            <input
              id={colorId}
              className="input"
              maxLength={MAX_TEXT}
              placeholder={t.filament.colorPlaceholder}
              value={shownColor}
              onChange={(e) => onChange({ color: toColor(e.target.value), spool_id: null, color_hex: '' })}
            />
            <ColorChips
              options={colors}
              value={value.color}
              onPick={(color) => onChange({ color, spool_id: null, color_hex: '' })}
            />
          </div>
        </>
      )}
    </div>
  );
}

/** Description of the chosen material with pros and cons; materials outside the catalogue only briefly. */
function MaterialCard({ option, children }: { option: MaterialOption; children: ReactNode }) {
  const t = useT();
  const texts = option.info ? t.materials[option.info.key] : null;
  // Variants such as “PETG Matte”: the properties of the base material, plus what the addition brings (in front).
  const pros =
    option.info && texts
      ? [...variantPros(option.value, option.info).map((key) => t.filament.variant[key]), ...texts.pros]
      : [];
  return (
    <div className="card space-y-3 p-4" aria-live="polite">
      <p className="font-medium">{texts ? texts.summary : t.filament.inStock(option.value)}</p>
      {texts && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <ul className="space-y-1 text-sm" aria-label={t.filament.pros}>
            {pros.map((pro) => (
              <li key={pro} className="flex gap-2">
                <ThumbsUp
                  className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                  aria-hidden
                />
                {pro}
              </li>
            ))}
          </ul>
          <ul className="space-y-1 text-sm" aria-label={t.filament.cons}>
            {texts.cons.map((con) => (
              <li key={con} className="flex gap-2">
                <ThumbsDown className="mt-0.5 size-4 shrink-0 text-red-600 dark:text-red-400" aria-hidden />
                {con}
              </li>
            ))}
          </ul>
        </div>
      )}
      {children}
    </div>
  );
}

/** Colour suggestions: from the stock with a colour dot, without filament in the inventory fixed suggestions. */
function ColorChips({
  options,
  value,
  onPick,
}: {
  options: (ColorOption | string)[];
  value: string;
  onPick: (color: string) => void;
}) {
  const t = useT();
  if (options.length === 0) return null;
  const current = value.trim().toLowerCase();
  return (
    <div
      className="scrollbar-none mt-2 -mr-4 flex gap-2 overflow-x-auto py-1 pr-4 lg:mr-0 lg:flex-wrap lg:overflow-visible lg:pr-0"
      role="group"
      aria-label={t.filament.colorSuggestionsLabel}
    >
      {options.map((o) => {
        const { name, hex } = typeof o === 'string' ? { name: o, hex: null } : o;
        const active = name.toLowerCase() === current;
        return (
          <button
            key={name}
            type="button"
            onClick={() => onPick(name)}
            aria-pressed={active}
            className={cn('chip shrink-0 px-3', active && 'chip-active')}
          >
            {hex && <Swatch hex={hex} className="size-4" />}
            {name === COLOR_ANY ? t.filament.anyColor : name}
          </button>
        );
      })}
    </div>
  );
}

/** The chosen spool: colour, material, rest, cost and photo. From the form values while the inventory loads. */
function SpoolSummary({
  value,
  spool,
  cost,
}: {
  value: FilamentValue;
  spool: Spool | null;
  cost: ReactNode;
}) {
  const t = useT();
  const details = [
    value.material || null,
    spool?.manufacturer ?? null,
    spool ? t.filament.remaining(spool.remaining_g) : null,
  ].filter(Boolean);
  return (
    <div className="card space-y-3 p-4" aria-live="polite">
      <div className="flex items-center gap-3">
        <Swatch hex={value.color_hex || null} className="size-10" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{value.color || spool?.name || t.filament.spoolFallback}</p>
          {details.length > 0 && <p className="muted truncate text-sm">{details.join(' · ')}</p>}
        </div>
      </div>
      {cost}
      {spool?.image_url && (
        <SpoolPhoto key={spool.image_url} src={spool.image_url} alt={t.filament.spoolPhoto(spool.name)} />
      )}
    </div>
  );
}

/** Photo of the spool from the inventory; left out if it does not load (offline, for example). */
function SpoolPhoto({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      className="mx-auto block max-h-60 max-w-full rounded-xl"
      onError={() => setFailed(true)}
    />
  );
}
