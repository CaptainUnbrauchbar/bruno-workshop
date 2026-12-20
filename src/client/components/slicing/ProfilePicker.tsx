// The process profile of a slicing (slicing view): the server's presets by their facets – layer height, speed, tree
// supports – with OrcaSlicer's name of the result small below, then the owner's own profiles from the desktop, and a
// search over all profiles once there are more own ones than the list shows. Controlled: the sheet on the phone keeps
// a draft until "Apply", the desktop's column applies at once.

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
  qualityWordOf,
  searchProfiles,
  speedOf,
  type ProfileFacets,
} from '../../lib/slicing';

/** A profile in plain words: "0.20 mm Standard" and "High Quality · tree supports" for a server preset; the owner's
 * own name and "own profile · tree supports" for one of his. */
export function profileTexts(profile: SlicingProfile, t: Messages): { title: string; facts: string } {
  const p = t.slicing.profile;
  const supports = profile.supports ? p.withSupports : p.noSupports;
  const mm = profile.layer_height_mm !== null ? p.millimetres(formatFixed(profile.layer_height_mm, 2)) : null;
  if (profile.source !== 'server')
    return { title: profile.name, facts: [mm ?? p.ownProfile, supports].join(' · ') };
  const word = qualityWordOf(profile.name);
  const title = [mm, word ? p.words[word] : null].filter(Boolean).join(' ') || profile.name;
  const speed = speedOf(profile);
  return { title, facts: [speed ? p.speeds[speed] : null, supports].filter(Boolean).join(' · ') };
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
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState('');

  const pick = (next: ProfileFacets) => {
    const profile = facetProfile(profiles, next);
    if (profile) onChange(profile.id);
  };

  const radioRow = (profile: SlicingProfile) => {
    const { title, facts } = profileTexts(profile, t);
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
            <span className="muted block truncate text-xs">{facts}</span>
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
            {grid.layers.map((layer) => {
              const active = isServerChoice && facets.layerMm === layer.mm;
              return (
                <button
                  key={layer.mm}
                  type="button"
                  aria-pressed={active}
                  onClick={() => pick({ ...facets, layerMm: layer.mm })}
                  className={cn(
                    'flex min-h-14 flex-col items-center justify-center rounded-field border px-2 py-1.5',
                    active
                      ? 'border-[1.5px] border-mark bg-accent-soft text-accent-ink'
                      : 'border-line hover:bg-raised',
                  )}
                >
                  <span className="figure text-[15px]">{p.millimetres(formatFixed(layer.mm, 2))}</span>
                  {layer.word && <span className="text-xs font-medium">{p.words[layer.word]}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {grid.speeds.length > 0 && (
        <div>
          <h3 className="label">{p.speed}</h3>
          <div
            className="seg grid p-1"
            style={{ gridTemplateColumns: `repeat(${grid.speeds.length}, minmax(0, 1fr))` }}
          >
            {grid.speeds.map((speed) => {
              const active = isServerChoice && facets.speed === speed;
              return (
                <button
                  key={speed}
                  type="button"
                  aria-pressed={active}
                  onClick={() => pick({ ...facets, speed })}
                  className={cn('seg-item min-h-10 text-sm', active && 'seg-item-active')}
                >
                  {p.speeds[speed]}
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
          onClick={() => pick({ ...facets, supports: !facets.supports })}
          className="flex min-h-11 w-full items-center gap-3 text-left"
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
      {grid.layers.length > 0 && (
        <p className="figure muted text-xs break-words">
          {isServerChoice && result ? `${p.gives} ${result.name}` : !result ? p.noMatch : null}
        </p>
      )}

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
