// Small parts both slicing pages use around a model: a row of the phone's dock, the plate's row in it, the way back to a
// plate's result, what the stage says instead of or beside the model, and the texts for a refusal.

import { Box, LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT, type Messages } from '../../i18n';
import { cn } from '../../lib/cn';
import { formatNumber } from '../../lib/format';
import type { ProjectPlate, StageModel } from '../../lib/project';
import { PlatePicture, usePlateTitle } from './ProjectPlates';
import type { SliceModel } from './useSliceModel';

/** The project's numbers of the colours that left nothing in the result, which the bridge's `detail` lists ("2, 3"). */
export const lostColours = (code: string | null | undefined, detail?: string | null): string[] | null =>
  code === 'colours_lost' && detail && /^\d+(, *\d+)*$/.test(detail) ? detail.split(/, */) : null;

/** The app's own text for a code of the bridge or of the reader in the browser; `null`: the bridge's words. The bridge
 * has one code for all it cannot read and names PrusaSlicer only in its `detail`. */
export function slicingFailure(
  code: string | null | undefined,
  t: Messages,
  detail?: string | null,
): string | null {
  const colours = lostColours(code, detail);
  if (colours) return t.slicing.coloursLost(colours.length, colours.join(', '));
  const texts: Partial<Record<string, string>> = t.slicing.failures;
  const key =
    code === 'project_unsupported' && detail?.includes('PrusaSlicer') ? 'project_prusaslicer' : code;
  return (key && Object.hasOwn(texts, key) && texts[key]) || null;
}

/** The colours of the stage: a filament for each of the project's, or `one` for everything. */
export function stageColors(
  stage: StageModel | null,
  colorOf: (colour: number) => string | null | undefined,
): Record<number, string | null> {
  const all = [...(stage?.colours ?? []), ...(stage?.seeThrough ?? [])].flatMap(({ colour }) => colour ?? []);
  return Object.fromEntries(all.map((colour) => [colour, colorOf(colour)?.slice(0, 7) ?? null]));
}

/** A row of the phone's dock that opens a sheet. */
export function DockRow({
  label,
  title,
  picture,
  onClick,
  children,
}: {
  label: string;
  title: string;
  picture?: ReactNode;
  onClick: () => void;
  /** Small lines below the title. */
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className="flex min-h-[72px] w-full items-center gap-3 px-4 py-2 text-left hover:bg-raised"
      onClick={onClick}
    >
      {picture}
      <span className="min-w-0 flex-1">
        <span className="lbl block">{label}</span>
        <span className="block truncate text-[17px] font-semibold">{title}</span>
        {children}
      </span>
      <span aria-hidden className="muted text-lg">
        ›
      </span>
    </button>
  );
}

export function PlateRow({ plate, onClick }: { plate: ProjectPlate; onClick: () => void }) {
  const t = useT();
  const title = usePlateTitle();
  return (
    <DockRow
      label={t.slicing.project.plates.row}
      title={title(plate)}
      picture={<PlatePicture plate={plate} className="size-10 shrink-0" />}
      onClick={onClick}
    />
  );
}

/** "Slice", beside the way back to the result when this plate of a project has one. */
export function SliceButtons({
  disabled,
  pending,
  onSlice,
  onShowResult,
}: {
  disabled: boolean;
  pending: boolean;
  onSlice: () => void;
  /** `null`: the plate has no result. */
  onShowResult: (() => void) | null;
}) {
  const s = useT().slicing;
  return (
    <div className={cn('grid gap-2', onShowResult && 'grid-cols-2')}>
      {onShowResult && (
        <button type="button" className="btn btn-secondary" onClick={onShowResult}>
          {s.project.plates.showResult}
        </button>
      )}
      <button type="button" className="btn btn-primary" disabled={disabled} onClick={onSlice}>
        {pending && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
        {s.slice}
      </button>
    </div>
  );
}

/** In the middle of the stage while there is no model on it: reading, failed, or too large to be drawn. */
export function StageMessage({ model, top }: { model: SliceModel; top: number }) {
  const s = useT().slicing;
  if (model.problem === 'load') {
    return (
      <p className="absolute inset-x-6 text-center text-sm text-bad" style={{ top: top + 40 }}>
        {s.stage.failed}
      </p>
    );
  }
  if (model.ready && !model.drawing) {
    return (
      <p
        className="muted absolute inset-x-6 flex flex-col items-center gap-2 text-center text-sm"
        style={{ top: top + 40 }}
      >
        <Box className="size-6" aria-hidden />
        {s.project.notDrawn}
      </p>
    );
  }
  return (
    <div className="muted absolute inset-0 flex items-center justify-center gap-2 text-sm">
      <LoaderCircle className="size-5 animate-spin" aria-hidden />
      {model.percent === null || model.ready
        ? s.stage.loading
        : s.project.reading(formatNumber(model.percent))}
    </div>
  );
}

const hasCutOut = (stage: StageModel | null): boolean =>
  stage?.seeThrough.some(({ colour }) => colour === null) === true;

/** How much of the stage's top `CutOutNote` takes, where it is not beside the model. */
export const cutOutNoteHeight = (stage: StageModel | null): number => (hasCutOut(stage) ? 40 : 0);

/** What the see-through shape in the warning colour is, on a plate that has one. */
export function CutOutNote({ stage, top }: { stage: StageModel | null; top: number }) {
  const s = useT().slicing.project;
  if (!hasCutOut(stage)) return null;
  return (
    <p
      className="pointer-events-none absolute left-4 flex items-center gap-2 rounded-control border border-line lg:left-6 bg-surface/90 px-2.5 py-1.5 text-xs"
      style={{ top: top + 8 }}
    >
      <span aria-hidden className="size-3 shrink-0 rounded-[3px] border border-warn bg-warn/35" />
      <span>
        <span className="font-semibold">{s.cutOut}</span>
        <span className="muted"> · {s.cutOutHint}</span>
      </span>
    </p>
  );
}
