// Further STLs of the request on the same plate, each with its own count: one print, in one filament and profile, that
// OrcaSlicer arranges. Only shown beside an STL, for a bridge that takes several (`max_models`), when the request has
// others. They lie as in their files: the tools of the page turn its own model alone.

import { useCallback, useMemo, useState } from 'react';
import { piecesOf, sliceableFormat, type SlicingOther } from '../../../shared/slicing';
import { useT } from '../../i18n';
import { CountField } from './Copies';
import { DockRow } from './ProjectSetup';

interface ModelFile {
  id: number;
  filename: string;
  deleted_at?: string | null;
}

export interface OtherModelsState {
  /** The other STLs to choose from; empty: nothing to show. */
  files: readonly ModelFile[];
  /** Those chosen, each at least once. */
  chosen: SlicingOther[];
  /** The pieces of them all. */
  pieces: number;
  countOf: (fileId: number) => number;
  /** The most of one: what the others and the page's own model leave of the pieces, none beyond the models. */
  maxOf: (fileId: number) => number;
  set: (fileId: number, count: number) => void;
  /** Takes over what an earlier slicing had. */
  adopt: (others: readonly SlicingOther[]) => void;
}

export function useOtherModels({
  files,
  fileId,
  copies,
  maxModels,
  maxCopies,
}: {
  /** The request's files; `undefined` while they are not known. */
  files: readonly ModelFile[] | undefined;
  /** The page's own model. */
  fileId: number;
  /** How often that one lies on the bed at least. */
  copies: number;
  maxModels: number;
  maxCopies: number;
}): OtherModelsState {
  const [counts, setCounts] = useState<ReadonlyMap<number, number>>(new Map());
  const list = useMemo(() => {
    const stls = (files ?? []).filter((file) => !file.deleted_at && sliceableFormat(file.filename) === 'stl');
    return maxModels > 1 && stls.some(({ id }) => id === fileId)
      ? stls.filter(({ id }) => id !== fileId)
      : [];
  }, [files, fileId, maxModels]);
  // One that was deleted meanwhile is none any more.
  const chosen = list.flatMap(({ id }) => {
    const count = counts.get(id) ?? 0;
    return count > 0 ? [{ file_id: id, copies: count }] : [];
  });
  const pieces = piecesOf(0, chosen);
  const countOf = (id: number) => chosen.find((other) => other.file_id === id)?.copies ?? 0;
  const adopt = useCallback(
    (others: readonly SlicingOther[]) =>
      setCounts(new Map(others.map((other) => [other.file_id, other.copies]))),
    [],
  );
  return {
    files: list,
    chosen,
    pieces,
    countOf,
    maxOf: (id) =>
      countOf(id) === 0 && chosen.length + 1 >= maxModels
        ? 0
        : Math.max(0, maxCopies - copies - (pieces - countOf(id))),
    set: (id, count) => setCounts((before) => new Map(before).set(id, count)),
    adopt,
  };
}

/** The other STLs, each with how often it lies on the plate too. */
export function OtherModels({ others, orient }: { others: OtherModelsState; orient: boolean }) {
  const t = useT();
  const o = t.slicing.others;
  return (
    <div className="space-y-3">
      <ul className="space-y-2">
        {others.files.map(({ id, filename }) => (
          <li key={id} className="flex items-center justify-between gap-3">
            <span className="min-w-0 text-[15px] break-words">{filename}</span>
            <span className="shrink-0">
              <CountField
                value={others.countOf(id)}
                min={0}
                max={others.maxOf(id)}
                labels={{ less: o.less(filename), more: o.more(filename), field: o.count(filename) }}
                onChange={(count) => others.set(id, count)}
              />
            </span>
          </li>
        ))}
      </ul>
      <p className="muted text-xs">
        {o.together} {orient ? o.oriented : o.asInFile}
      </p>
    </div>
  );
}

/** The row of the phone's dock that opens them. */
export function OtherModelsRow({ others, onClick }: { others: OtherModelsState; onClick: () => void }) {
  const t = useT();
  const o = t.slicing.others;
  return (
    <DockRow
      label={o.title}
      title={others.pieces > 0 ? o.chosen(others.chosen.length, others.pieces) : o.none}
      onClick={onClick}
    />
  );
}
