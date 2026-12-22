// What a sliced print in several filaments takes: a row per filament with its grams and how much of them is purged,
// and the number of changes. Before the release, on the result of both slicing pages (the owner's wish: the cost of
// colours is seen first).

import { useT } from '../../i18n';
import { formatNumber } from '../../lib/format';
import { SpoolSwatchRing } from './SpoolPicker';

export interface FilamentAmount {
  key: string;
  /** "A1", or `null` without a slot. */
  place: string | null;
  /** A spool, not just a material: without a place it has to be loaded first. */
  spool: boolean;
  name: string;
  color: string | null;
  grams: number | null;
  purgedGrams: number | null;
}

const grams = (value: number) => formatNumber(Math.round(value * 10) / 10);

export function FilamentAmounts({
  filaments,
  changes,
  loadedKnown = false,
}: {
  filaments: readonly FilamentAmount[];
  changes: number | null;
  /** What is in the AMS is known: a spool that is not says so (never for a person without a view of the AMS). */
  loadedKnown?: boolean;
}) {
  const t = useT();
  const c = t.slicing.check;
  const purged = filaments.reduce((sum, entry) => sum + (entry.purgedGrams ?? 0), 0);
  return (
    <div className="space-y-2">
      <ul className="divide-y divide-line rounded-field border border-line">
        {filaments.map((entry) => (
          <li key={entry.key} className="flex min-h-[52px] items-center gap-3 px-3 py-2">
            <SpoolSwatchRing color={entry.color} className="size-8" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-medium">
                {entry.place && <span className="figure muted mr-2 text-xs">{entry.place}</span>}
                {entry.name}
              </span>
              {loadedKnown && entry.spool && !entry.place && (
                <span className="block text-xs text-warn">{t.slicing.spool.notLoaded}</span>
              )}
            </span>
            <span className="shrink-0 text-right">
              <span className="figure block text-[15px] font-semibold">
                {entry.grams === null ? '–' : t.slots.grams(grams(entry.grams))}
              </span>
              {!!entry.purgedGrams && (
                <span className="figure muted block text-xs">{c.purged(grams(entry.purgedGrams))}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
      <p className="muted text-xs">
        {changes !== null && <span className="font-medium text-ink-2">{c.changes(changes)}</span>}
        {changes !== null && purged > 0 && ' · '}
        {purged > 0 && c.purgedHint}
      </p>
    </div>
  );
}
