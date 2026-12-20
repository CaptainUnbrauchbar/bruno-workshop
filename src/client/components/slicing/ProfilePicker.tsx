// The process profile of a slicing (slicing view): the server's presets – OrcaSlicer's for the P2S and the printer's
// nozzle – by their facets: layer height, variant (High Quality, Balanced Quality, Standard, as OrcaSlicer names them)
// and tree supports, combinations the server does not have disabled; then the owner's own profiles from the desktop, and a search over all profiles once there are more own ones than the
// list shows. Controlled: the sheet on the phone keeps a draft until "Apply", the desktop's column applies at once.

import { Search } from 'lucide-react';
import { useId, useState } from 'react';
import type { SlicingProfile } from '../../../shared/bridgeSlicing';
import { useT, type Messages } from '../../i18n';
import { cn } from '../../lib/cn';
import { formatFixed, formatNumber } from '../../lib/format';
import {
  facetGrid,
  facetProfile,
  facetsFor,
  OWN_PROFILES_SHOWN,
  ownProfiles,
  searchProfiles,
  settleFacets,
  supportsChoiceAt,
  treeSupportsOf,
  variantOf,
  variantOfName,
  variantsAt,
  type ProfileFacets,
  type Variant,
} from '../../lib/slicing';

/** A variant by OrcaSlicer's name ("High Quality"); one a newer bridge names, in words ("ultra_fine" → "Ultra Fine"). */
export function variantLabel(variant: Variant, t: Messages): string {
  const known = t.slicing.profile.variants;
  if (variant in known) return known[variant as keyof typeof known];
  return variant
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(' ');
}

export interface ProfileTexts {
  /** "0.16 mm High Quality" for a server preset, as OrcaSlicer names it; the owner's own name for his. */
  title: string;
  /** Its own line: "Tree supports", "Supports" or "No supports"; for an own profile with its layer height first. */
  supports: string;
  /** OrcaSlicer's preset an own profile builds on (its `inherits`), small below; `null` for a server preset. */
  base: string | null;
}

/** A profile in the words of the summary (the dock and the check step). */
export function profileTexts(profile: SlicingProfile, t: Messages): ProfileTexts {
  const p = t.slicing.profile;
  // Tree supports are the facet; an own profile may make normal ones.
  const supports = treeSupportsOf(profile)
    ? p.withSupports
    : profile.supports
      ? p.normalSupports
      : p.noSupports;
  const mm = profile.layer_height_mm !== null ? p.millimetres(formatFixed(profile.layer_height_mm, 2)) : null;
  if (profile.source !== 'server') {
    return {
      title: profile.name,
      supports: [mm ?? p.ownProfile, supports].join(' · '),
      base: profile.inherits,
    };
  }
  const variant = variantOf(profile);
  // Never the server's file name (`0.20mm High Quality @BBL P2S - tree supports (server)`): the facets name it.
  const title = mm && variant ? `${mm} ${variantLabel(variant, t)}` : plainPresetName(profile.name);
  return { title, supports, base: null };
}

/** A server preset's name without the server's additions: `0.20mm Standard @BBL P2S - tree supports (server)` → `0.20mm Standard`. */
export function plainPresetName(name: string): string {
  const plain = name.replace(/\s*\(server\)\s*$/i, '');
  return plain.replace(/\s*@BBL\b.*$/i, '') || plain;
}

/**
 * A slicing's profile (`{id, name}`) when the list no longer has it (another nozzle, a profile removed): a server
 * preset read from its name in the words of the summary, never its file name; an own profile by its name.
 */
export function profileTextsOfName(
  ref: { id: string; name: string },
  t: Messages,
): { title: string; supports: string | null } {
  if (!ref.id.startsWith('server:')) return { title: ref.name, supports: null };
  const p = t.slicing.profile;
  const mm = /^(\d+(?:\.\d+)?)\s*mm\b/i.exec(ref.name)?.[1];
  const variant = variantOfName(ref.name);
  const title =
    mm && variant
      ? `${p.millimetres(formatFixed(Number(mm), 2))} ${variantLabel(variant, t)}`
      : plainPresetName(ref.name);
  return { title, supports: /tree supports/i.test(ref.name) ? p.withSupports : p.noSupports };
}

interface ProfilePickerProps {
  profiles: readonly SlicingProfile[];
  value: string | null;
  onChange: (id: string) => void;
}

export function ProfilePicker({ profiles, value, onChange }: ProfilePickerProps) {
  const t = useT();
  const p = t.slicing.profile;
  const searchId = useId();
  const current = profiles.find((profile) => profile.id === value) ?? null;
  const grid = facetGrid(profiles);
  const facets = facetsFor(profiles, current);
  const isServerChoice = current?.source === 'server';
  const result = facetProfile(profiles, facets);
  const own = ownProfiles(profiles);
  const variantsHere = variantsAt(profiles, facets.layerMm);
  const supportsChoice = supportsChoiceAt(profiles, facets.layerMm, facets.variant);
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState('');

  /** The nearest preset the server has: a layer height with one variant takes it, a missing one the first. */
  const pick = (next: ProfileFacets) => {
    const profile = facetProfile(profiles, settleFacets(profiles, next));
    if (profile) onChange(profile.id);
  };

  const radioRow = (profile: SlicingProfile) => {
    const { title, supports } = profileTexts(profile, t);
    const checked = profile.id === value;
    return (
      <li key={profile.id}>
        <button
          type="button"
          role="radio"
          aria-checked={checked}
          onClick={() => onChange(profile.id)}
          className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left hover:bg-raised"
        >
          <span
            aria-hidden
            className={cn(
              'flex size-5 shrink-0 items-center justify-center rounded-full border-[1.5px]',
              checked ? 'border-mark' : 'border-field',
            )}
          >
            {checked && <span className="size-2.5 rounded-full bg-mark" />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{title}</span>
            <span className="muted block truncate text-xs">{supports}</span>
          </span>
        </button>
      </li>
    );
  };

  const listed = showAll ? searchProfiles(profiles, query) : own.slice(0, OWN_PROFILES_SHOWN);

  return (
    <div className="space-y-5">
      {grid.layers.length > 0 && (
        <div>
          <h3 className="label">{p.layerHeight}</h3>
          <div
            className="grid gap-2"
            style={{ gridTemplateColumns: `repeat(${grid.layers.length}, minmax(0, 1fr))` }}
          >
            {grid.layers.map((mm) => {
              const active = isServerChoice && facets.layerMm === mm;
              return (
                <button
                  key={mm}
                  type="button"
                  aria-pressed={active}
                  onClick={() => pick({ ...facets, layerMm: mm })}
                  className={cn(
                    'flex min-h-12 items-center justify-center rounded-field border px-2 py-1.5',
                    active
                      ? 'border-[1.5px] border-mark bg-accent-soft text-accent-ink'
                      : 'border-line hover:bg-raised',
                  )}
                >
                  <span className="figure text-[15px]">{p.millimetres(formatFixed(mm, 2))}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      {grid.variants.length > 0 && (
        <div>
          <h3 className="label">{p.variant}</h3>
          <div
            className="seg grid p-1"
            style={{ gridTemplateColumns: `repeat(${grid.variants.length}, minmax(0, 1fr))` }}
          >
            {grid.variants.map((variant) => {
              const active = isServerChoice && facets.variant === variant;
              // OrcaSlicer has this variant at another layer height only.
              const missing = !variantsHere.includes(variant);
              return (
                <button
                  key={variant}
                  type="button"
                  aria-pressed={active}
                  disabled={missing}
                  onClick={() => pick({ ...facets, variant })}
                  className={cn(
                    'seg-item min-h-10 px-1 text-sm leading-tight',
                    active && 'seg-item-active',
                    missing && 'cursor-not-allowed opacity-40',
                  )}
                >
                  {variantLabel(variant, t)}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {grid.supportsToggle && (
        <button
          type="button"
          role="switch"
          aria-checked={facets.supports}
          disabled={!supportsChoice}
          onClick={() => pick({ ...facets, supports: !facets.supports })}
          className={cn(
            'flex min-h-11 w-full items-center gap-3 text-left',
            !supportsChoice && 'cursor-not-allowed opacity-40',
          )}
        >
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{p.supports}</span>
            <span className="muted block text-xs">{p.supportsHint}</span>
          </span>
          <span className={cn('toggle', facets.supports && 'toggle-on')} aria-hidden>
            <span />
          </span>
        </button>
      )}
      {grid.layers.length > 0 && isServerChoice && !result && <p className="muted text-xs">{p.noMatch}</p>}

      {own.length > 0 && (
        <section className="space-y-2 border-t border-line pt-4">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="section-title">
              {p.own} <span className="figure muted font-normal">{formatNumber(own.length)}</span>
            </h3>
            <span className="muted text-xs">{p.ownSource}</span>
          </div>
          {showAll && (
            <label htmlFor={searchId} className="relative block">
              <span className="sr-only">{p.search}</span>
              <Search
                className="muted pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
                aria-hidden
              />
              <input
                id={searchId}
                type="search"
                className="input pl-9"
                placeholder={p.search}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          )}
          {listed.length > 0 ? (
            <ul role="radiogroup" aria-label={p.own} className="card divide-y divide-line overflow-hidden">
              {listed.map(radioRow)}
            </ul>
          ) : (
            <p className="muted text-sm">{p.searchNone}</p>
          )}
          {own.length > OWN_PROFILES_SHOWN && !showAll && (
            <button type="button" className="btn btn-ghost w-full" onClick={() => setShowAll(true)}>
              {p.allOwn}
            </button>
          )}
        </section>
      )}
    </div>
  );
}
