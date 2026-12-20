// The printer's nozzle in the slicing set-up, as information without a choice: the bridge lists only the profiles for
// the nozzle the printer reports (`nozzle` of `GET /api/slicing/profiles`), and refuses to slice while it has never
// reported one or cannot read its kind (`nozzle_unknown`). A bridge before the nozzle's profiles does not say: the view
// then shows no row.

import type { SlicingProfileList } from '../../../shared/bridgeSlicing';
import { useT } from '../../i18n';
import { formatNumber } from '../../lib/format';

type Nozzle = NonNullable<SlicingProfileList['nozzle']>;

interface NozzleInfoProps {
  nozzle: Nozzle;
  /** A row of the phone's dock instead of a section of the desktop column. */
  row?: boolean;
}

export function NozzleInfo({ nozzle, row = false }: NozzleInfoProps) {
  const t = useT();
  const n = t.slicing.nozzle;
  const diameter = nozzle.diameter_mm;
  const known = nozzle.known && diameter !== null;
  // Three states: known; a diameter of a kind the bridge cannot read (standard or high flow); never reported.
  const value =
    diameter !== null ? (
      <span className="flex items-center gap-2">
        <span className="figure font-semibold">{n.size(formatNumber(diameter))}</span>
        {known && nozzle.flow === 'high_flow' && (
          <span className="chip text-xs" title={n.highFlowName}>
            {n.highFlow}
          </span>
        )}
        {!known && <span className="text-warn">{n.kindUnknown}</span>}
      </span>
    ) : (
      <span className="text-warn">{n.unknown}</span>
    );
  const hint = !known && (
    <p className="text-xs text-warn">{diameter !== null ? n.kindUnknownHint : n.unknownHint}</p>
  );
  if (row) {
    return (
      <div className="space-y-1 px-4 py-3">
        <div className="flex min-h-8 items-center justify-between gap-3">
          <span className="lbl">{n.title}</span>
          {value}
        </div>
        {hint}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <h2 className="section-title">{n.title}</h2>
      {value}
      {hint}
    </div>
  );
}
