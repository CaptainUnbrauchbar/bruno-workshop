// The colours of a project's plate and what each is printed with (docs/SLICING_3MF.md in the umbrella repo, section
// 6): the switch "Print in one colour", a row per colour with its filament, what is still wrong, and the picker for
// one colour. Shown only for a plate with several colours; the logic is useColours.ts.

import { ArrowRight, TriangleAlert } from 'lucide-react';
import type { CSSProperties } from 'react';
import { MATERIALS } from '../../../shared/filaments';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';
import { formatNumber } from '../../lib/format';
import type { ProjectFilament } from '../../lib/project/types';
import {
  colourDistance,
  differentFilaments,
  materialKeyOf,
  type ColourFilament,
} from '../../lib/projectColours';
import { SpoolSwatchRing } from './SpoolPicker';
import { plainFilament, type Colours } from './useColours';

const PLAIN_MATERIALS = MATERIALS.filter((entry) => entry.basic).map((entry) => entry.key);

/** The colour as the author had it: a plain square, never mistaken for a spool. */
export function ProjectSwatch({ color, className }: { color: string | null; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-block shrink-0 rounded-control border border-line-strong',
        !color && 'bg-sunk',
        className,
      )}
      style={color ? ({ background: color } as CSSProperties) : undefined}
    />
  );
}

/** The chosen filaments side by side, for a row that opens the colours. */
export function FilamentStack({ colours }: { colours: Colours }) {
  const shown = [...new Map([...colours.chosen.values()].map((entry) => [entry.key, entry])).values()].slice(
    0,
    4,
  );
  return (
    <span aria-hidden className="flex shrink-0 -space-x-4">
      {shown.map((entry) => (
        <SpoolSwatchRing key={entry.key} color={entry.color} className="size-10" />
      ))}
    </span>
  );
}

/** "3 colours · 2 filaments". */
export function useColourSummary(): (colours: Colours) => string {
  const t = useT();
  return (colours) =>
    t.slicing.project.colours.summary(colours.all.length, differentFilaments(colours.chosen));
}

export function OneColourSwitch({ colours }: { colours: Colours }) {
  const t = useT();
  const c = t.slicing.project.colours;
  const { forced, one } = colours;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={one}
      disabled={forced !== null}
      className="flex min-h-11 w-full items-center gap-3 text-left"
      onClick={() => colours.setOne(!one)}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium">{c.one}</span>
        <span className={cn('block text-xs', forced ? 'text-warn' : 'text-muted')}>
          {forced === 'paint'
            ? c.forcedPaint
            : forced === 'max'
              ? c.forcedMax
              : one
                ? c.oneHint
                : c.severalHint}
        </span>
      </span>
      <span className={cn('toggle', one && 'toggle-on', forced && 'opacity-60')} aria-hidden>
        <span />
      </span>
    </button>
  );
}

export function ColourRows({
  colours,
  filaments,
  loadedKnown = false,
  onChoose,
}: {
  colours: Colours;
  /** The author's, colour 1 first. */
  filaments: readonly ProjectFilament[];
  /** What is in the AMS is known: a spool that is not says so (never for a person without a view of the AMS). */
  loadedKnown?: boolean;
  onChoose: (colour: number) => void;
}) {
  const t = useT();
  const c = t.slicing.project.colours;
  return (
    <div className="space-y-3">
      <ul className="divide-y divide-line rounded-field border border-line">
        {colours.all.map((colour) => {
          const filament = colours.chosen.get(colour) ?? null;
          const notLoaded =
            loadedKnown && filament?.choice.kind === 'spool' ? t.slicing.spool.notLoaded : null;
          const facts = [
            filament?.place,
            filament?.grams != null ? t.slots.grams(formatNumber(Math.round(filament.grams))) : null,
          ].filter(Boolean);
          const number = formatNumber(colour);
          return (
            <li key={colour}>
              <button
                type="button"
                className="flex min-h-[60px] w-full items-center gap-3 px-3 py-2 text-left hover:bg-raised"
                aria-label={c.change(
                  number,
                  [filament?.name ?? c.none, notLoaded].filter(Boolean).join(', '),
                )}
                onClick={() => onChoose(colour)}
              >
                <span className="flex w-24 shrink-0 items-center gap-2">
                  <ProjectSwatch color={filaments[colour - 1]?.color ?? null} className="size-6" />
                  <span className="muted text-[13px] whitespace-nowrap">{c.colour(number)}</span>
                </span>
                <ArrowRight className="size-4 shrink-0 text-muted" aria-hidden />
                <SpoolSwatchRing color={filament?.color ?? null} className="size-9" />
                <span className="min-w-0 flex-1">
                  <span className={cn('block truncate text-[15px] font-semibold', !filament && 'text-warn')}>
                    {filament?.name ?? c.none}
                  </span>
                  {(notLoaded || facts.length > 0) && (
                    <span className="muted block text-xs">
                      {notLoaded}
                      {notLoaded && facts.length > 0 && ' · '}
                      <span className="figure whitespace-nowrap">{facts.join(' · ')}</span>
                    </span>
                  )}
                </span>
                <span aria-hidden className="muted text-lg">
                  ›
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <ColourProblems colours={colours} />
    </div>
  );
}

export function ColourProblems({ colours }: { colours: Colours }) {
  const t = useT();
  const c = t.slicing.project.colours;
  if (colours.problems.length === 0) return null;
  return (
    <div className="flex items-start gap-3 rounded-field bg-warn-soft p-3 text-warn" role="status">
      <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div className="min-w-0 space-y-1 text-[13px] font-medium">
        {colours.problems.map((problem) => (
          <p key={problem.kind}>
            {problem.kind === 'missing'
              ? c.missing(problem.colours.map((colour) => formatNumber(colour)).join(', '))
              : problem.kind === 'materials'
                ? c.materials(problem.materials.join(' + '))
                : c.tooMany(formatNumber(problem.count), formatNumber(problem.max))}
          </p>
        ))}
      </div>
    </div>
  );
}

/** What one colour can be printed with: what is in the AMS, the other spools with the nearest colour first, and – for
 * a person's own slicing – any spool of a material in the project's colour. */
export function ColourPicker({
  color,
  candidates,
  value,
  plain,
  onChange,
}: {
  /** The project's colour, as the author had it. */
  color: string | null;
  candidates: readonly ColourFilament[];
  value: ColourFilament | null;
  plain: boolean;
  onChange: (filament: ColourFilament) => void;
}) {
  const t = useT();
  const c = t.slicing.project.colours;
  const f = t.userSlicing.filament;
  const loaded = candidates.filter((entry) => entry.place !== null);
  // The material of the others first: choosing it changes nothing but this colour.
  const material = value && materialKeyOf(value.material);
  const other = (entry: ColourFilament) =>
    Number(material !== null && materialKeyOf(entry.material) !== material);
  const shelf = candidates
    .filter((entry) => entry.place === null)
    .sort((a, b) => other(a) - other(b) || colourDistance(color, a.color) - colourDistance(color, b.color));
  const group = (title: string, entries: readonly ColourFilament[]) =>
    entries.length > 0 && (
      <section className="space-y-2">
        <h3 className="lbl">{title}</h3>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={title}>
          {entries.map((entry) => {
            const active = entry.key === value?.key;
            return (
              <button
                key={entry.key}
                type="button"
                role="radio"
                aria-checked={active}
                className={cn(
                  'flex min-h-[64px] items-center gap-3 rounded-field border px-3 py-2 text-left transition',
                  active
                    ? 'border-[1.5px] border-mark bg-accent-soft'
                    : 'border-line bg-surface hover:bg-raised',
                )}
                onClick={() => onChange(entry)}
              >
                <SpoolSwatchRing color={entry.color} className="size-10" />
                <span className="min-w-0 flex-1">
                  {entry.place && (
                    <span className={cn('figure block text-xs', active ? 'text-accent-ink' : 'text-muted')}>
                      {entry.place}
                    </span>
                  )}
                  <span className="block truncate text-[15px] font-semibold">{entry.name}</span>
                  {entry.grams !== null && (
                    <span className="figure muted block text-xs">
                      {f.left(formatNumber(Math.round(entry.grams)))}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </section>
    );
  return (
    <div className="space-y-4">
      {group(c.loaded, loaded)}
      {group(loaded.length > 0 ? c.shelf : f.spools, shelf)}
      {plain && (
        <section className="space-y-2">
          <h3 className="lbl">{f.material}</h3>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={f.material}>
            {PLAIN_MATERIALS.map((material) => {
              const own = plainFilament(material, color);
              const active = own.key === value?.key;
              return (
                <button
                  key={material}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={cn('chip', active && 'chip-active')}
                  onClick={() => onChange(own)}
                >
                  {material}
                </button>
              );
            })}
          </div>
        </section>
      )}
      <p className="muted text-xs">{c.sameMaterial}</p>
    </div>
  );
}
