// Filamentauswahl im Auftragsformular. Material als Buttons – mit Inventar-App nur, was im Vorrat ist (auch
// Mischungen wie PC-ABS oder Unbekanntes) – mit Vor- und Nachteilen und Kostenschätzung, darunter die Farbe mit den
// vorrätigen Farben als Vorschlag. Wer eine bestimmte Rolle will, wählt „Vorhandene Filamentrolle wählen“: Dann
// erscheint die Liste aller Spulen, und Material und Farbe ergeben sich aus der gewählten Spule.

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
import { densityOf, formatEuro, formatEuroRange, formatGramRange } from '../../shared/filaments';
import { COLOR_SUGGESTIONS } from '../../shared/jobs';
import type { Spool } from '../../shared/schemas';
import { useFilaments } from '../api/queries';
import { cn } from '../lib/cn';
import {
  CATALOG_OPTIONS,
  densityForOption,
  estimateJob,
  groupSpools,
  isVariant,
  matchOption,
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
  /** Summe der Modellvolumen (cm³) für die Schätzung; `null` ohne auswertbares Modell. */
  volumeCm3: number | null;
  quantity: number;
}

const ANY = 'egal';
// Wer sich nicht auskennt, überlässt die Wahl dem Admin; steht so als Material im Auftrag.
const UNDECIDED = 'Keine Ahnung';
// Wie die Eingabefelder (jobFields in schemas.ts)
const MAX_TEXT = 50;
const ANY_COLOR: ColorOption = { name: 'egal', hex: null };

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

const PRICE_SOURCE: Record<PriceInfo['source'], string> = {
  spool: 'Preis der gewählten Spule',
  inventory: 'Preis aus dem Inventar',
  typical: 'typischer Marktpreis',
};

/** Kostenschätzung: aus dem Modellvolumen, sonst Preis je 10 g. */
function CostBox({
  price,
  estimate,
  quantity,
}: {
  price: PriceInfo | null;
  estimate: JobEstimate | null;
  quantity: number;
}) {
  if (!price && !estimate) return null;
  const forQuantity = quantity > 1 ? ` für ${quantity} Stück` : '';
  return (
    <div className="flex gap-2 rounded-xl bg-stone-100 p-3 text-sm dark:bg-stone-800/70">
      <Coins className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
      <div>
        {estimate ? (
          <p>
            <span className="font-semibold">
              ca. {formatGramRange(estimate.grams)}
              {estimate.cost && ` · ${formatEuroRange(estimate.cost)}`}
            </span>
            {forQuantity}
          </p>
        ) : (
          price && (
            <p>
              <span className="font-semibold">ca. {formatEuro(price.eurPerKg / 100)} je 10 g</span> – ein
              kleines Teil wiegt 5–30 g.
            </p>
          )
        )}
        <p className="muted text-xs">
          {price
            ? `${formatEuro(price.eurPerKg)}/kg (${PRICE_SOURCE[price.source]}). `
            : 'Kein Preis im Inventar hinterlegt. '}
          {estimate
            ? 'Geschätzt aus dem Modellvolumen mit üblicher Füllung.'
            : 'Mit einem STL-, 3MF- oder OBJ-Modell wird die Schätzung genauer.'}
        </p>
      </div>
    </div>
  );
}

export function FilamentSelector({ value, onChange, volumeCm3, quantity }: FilamentSelectorProps) {
  const { data: overview } = useFilaments();
  const loaded = overview !== undefined;
  const inStock = overview?.connected === true;
  const spools = overview?.spools ?? [];
  const selectId = useId();
  const colorId = useId();

  // Mit Inventar-App nur Materialien aus dem Vorrat, sonst der ganze Katalog; solange es lädt, noch keine.
  const options = !loaded ? [] : inStock ? stockMaterials(spools) : CATALOG_OPTIONS;
  const selected = spools.find((s) => s.id === value.spool_id) ?? null;
  // Gespeicherte Spule ist nicht (mehr) im Vorrat: Material und Farbe bleiben als Wunsch stehen.
  const missing = value.spool_id !== null && !selected && inStock;
  // Solange das Inventar lädt oder nicht erreichbar ist, gilt die gespeicherte Spule weiter.
  const spoolMode = value.spool_id !== null && !missing;

  const [editing, setEditing] = useState(false);
  const [picking, setPicking] = useState(false);
  const pickingSpool = spoolMode || picking;

  const materialKey = value.material.trim().toLowerCase();
  const isAny = materialKey === ANY;
  const isUndecided = materialKey === UNDECIDED.toLowerCase();
  const option = pickingSpool ? null : matchOption(options, value.material);
  const custom = loaded && !pickingSpool && materialKey !== '' && !option && !isAny && !isUndecided;
  const otherActive = !pickingSpool && (editing || custom);
  const optionActive = (o: MaterialOption) => !editing && option === o;

  // Aus dem Rollen-Modus heraus: Die Farbe gehörte zur Spule und passt nicht mehr.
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
    // Material und Farbe kommen aus der Spule; bis dahin nichts Unsichtbares mitschicken.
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
      : COLOR_SUGGESTIONS;

  return (
    <div className="space-y-4">
      <div>
        <p className="label">Material (optional)</p>
        <div role="radiogroup" aria-label="Material" className="flex flex-wrap gap-2">
          <button
            type="button"
            role="radio"
            aria-checked={isUndecided && !editing && !pickingSpool}
            className={cn('chip', isUndecided && !editing && !pickingSpool && 'chip-active')}
            onClick={() => pickMaterial(UNDECIDED)}
          >
            <CircleHelp className="size-3.5" aria-hidden />
            Keine Ahnung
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
              {o.label}
            </button>
          ))}
          <button
            type="button"
            role="radio"
            aria-checked={isAny && !editing && !pickingSpool}
            className={cn('chip', isAny && !editing && !pickingSpool && 'chip-active')}
            onClick={() => pickMaterial(ANY)}
          >
            Egal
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
            Anderes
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
              Vorhandene Filamentrolle wählen
            </button>
          )}
        </div>
        {otherActive && (
          <input
            className="input mt-2"
            maxLength={MAX_TEXT}
            placeholder="z. B. PLA Silk, Holz-PLA, Carbon-PETG"
            aria-label="Anderes Material"
            value={value.material}
            onChange={(e) => onChange({ material: e.target.value, spool_id: null, color_hex: '' })}
          />
        )}
        {isUndecided && !editing && !pickingSpool && (
          <p className="muted mt-2 text-sm" aria-live="polite">
            Kein Problem – der Admin sucht ein passendes Material aus.
          </p>
        )}
        {missing && !picking && (
          <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
            Die bisher gewählte Filamentrolle ist nicht mehr vorrätig – Material und Farbe bleiben als Wunsch
            stehen.
          </p>
        )}
        {overview && !overview.connected && overview.error && (
          <p className="muted mt-2 flex items-center gap-1.5 text-xs">
            <CircleAlert className="size-3.5 shrink-0" aria-hidden />
            Vorrat gerade nicht abrufbar: {overview.error}
          </p>
        )}
      </div>

      {pickingSpool ? (
        <>
          {spools.length > 0 && (
            <div>
              <label htmlFor={selectId} className="label">
                Filamentrolle
              </label>
              <div className="relative">
                <select
                  id={selectId}
                  className="input appearance-none pr-10"
                  value={selected ? String(selected.id) : ''}
                  onChange={(e) => pickSpool(e.target.value)}
                >
                  <option value="" disabled>
                    Rolle auswählen …
                  </option>
                  {groupSpools(spools).map((group) => (
                    <optgroup key={group.material} label={group.material}>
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
              Farbe (optional)
            </label>
            <input
              id={colorId}
              className="input"
              maxLength={MAX_TEXT}
              placeholder="z. B. Schwarz"
              value={value.color}
              onChange={(e) => onChange({ color: e.target.value, spool_id: null, color_hex: '' })}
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

/** Beschreibung des gewählten Materials mit Vor- und Nachteilen; Materialien außerhalb des Katalogs nur kurz. */
function MaterialCard({ option, children }: { option: MaterialOption; children: ReactNode }) {
  const { info } = option;
  return (
    <div className="card space-y-3 p-4" aria-live="polite">
      {info && isVariant(option) && (
        <p className="muted -mb-2 text-xs">
          {option.label} ist eine Variante von {info.name} und verhält sich beim Drucken ähnlich.
        </p>
      )}
      <p className="font-medium">{info ? info.summary : `${option.label} ist im Vorrat.`}</p>
      {info && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <ul className="space-y-1 text-sm" aria-label="Vorteile">
            {info.pros.map((pro) => (
              <li key={pro} className="flex gap-2">
                <ThumbsUp
                  className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                  aria-hidden
                />
                {pro}
              </li>
            ))}
          </ul>
          <ul className="space-y-1 text-sm" aria-label="Nachteile">
            {info.cons.map((con) => (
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

/** Farb-Vorschläge: aus dem Vorrat mit Farbtupfer, ohne Inventar-App feste Vorschläge. */
function ColorChips({
  options,
  value,
  onPick,
}: {
  options: (ColorOption | string)[];
  value: string;
  onPick: (color: string) => void;
}) {
  if (options.length === 0) return null;
  const current = value.trim().toLowerCase();
  return (
    <div
      className="scrollbar-none mt-2 -mr-4 flex gap-2 overflow-x-auto py-1 pr-4 lg:mr-0 lg:flex-wrap lg:overflow-visible lg:pr-0"
      role="group"
      aria-label="Farb-Vorschläge"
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
            {name}
          </button>
        );
      })}
    </div>
  );
}

/** Gewählte Spule: Farbe, Material, Rest, Kosten und Foto. Aus den Formularwerten, solange das Inventar lädt. */
function SpoolSummary({
  value,
  spool,
  cost,
}: {
  value: FilamentValue;
  spool: Spool | null;
  cost: ReactNode;
}) {
  const details = [
    value.material || null,
    spool?.manufacturer ?? null,
    spool ? `${spool.remaining_g} g übrig` : null,
  ].filter(Boolean);
  return (
    <div className="card space-y-3 p-4" aria-live="polite">
      <div className="flex items-center gap-3">
        <Swatch hex={value.color_hex || null} className="size-10" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{value.color || spool?.name || 'Spule aus dem Inventar'}</p>
          {details.length > 0 && <p className="muted truncate text-sm">{details.join(' · ')}</p>}
        </div>
      </div>
      {cost}
      {spool?.image_url && (
        <SpoolPhoto key={spool.image_url} src={spool.image_url} alt={`Foto: ${spool.name}`} />
      )}
    </div>
  );
}

/** Foto der Spule aus der Inventar-App; fällt weg, wenn es nicht lädt (z. B. offline). */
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
