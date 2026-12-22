// Small parts both slicing pages use around a model: a row of the phone's dock, the plate's row in it, the note that a
// plate has a result, what the stage says instead of or beside the model, and the texts for a refusal.

import { Box, LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT, type Messages } from '../../i18n';
import { formatNumber } from '../../lib/format';
import type { Project, ProjectPlate, StageModel } from '../../lib/project';
import { PlatePicture, usePlateTitle } from './ProjectPlates';
import type { SliceModel } from './useSliceModel';

/** The app's own text for a code of the bridge or of the reader in the browser; `null`: the bridge's words. */
export function slicingFailure(code: string | null | undefined, t: Messages): string | null {
  const texts: Partial<Record<string, string>> = t.slicing.failures;
  return (code && Object.hasOwn(texts, code) && texts[code]) || null;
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

export function PlateRow({
  project,
  plate,
  onClick,
}: {
  project: Project;
  plate: ProjectPlate;
  onClick: () => void;
}) {
  const t = useT();
  const title = usePlateTitle();
  return (
    <DockRow
      label={t.slicing.project.plates.row}
      title={title(plate)}
      picture={<PlatePicture project={project} plate={plate} className="size-10 shrink-0" />}
      onClick={onClick}
    />
  );
}

/** Above "Slice": this plate has a result already. */
export function PlateHasResult({ onShow }: { onShow: () => void }) {
  const p = useT().slicing.project.plates;
  return (
    <div className="flex min-h-11 items-center justify-between gap-3">
      <span className="led led-done min-w-0 text-[13px]">{p.hasResult}</span>
      <button type="button" className="btn btn-ghost btn-sm -mr-2 shrink-0" onClick={onShow}>
        {p.showResult}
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
  if (model.ready) {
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
      {model.percent === null ? s.stage.loading : s.project.reading(formatNumber(model.percent))}
    </div>
  );
}

/** What the see-through shape in the warning colour is, on a plate that has one. */
export function CutOutNote({ stage, top }: { stage: StageModel | null; top: number }) {
  const s = useT().slicing.project;
  if (!stage?.seeThrough.some(({ colour }) => colour === null)) return null;
  return (
    <p
      className="pointer-events-none absolute left-4 flex items-center gap-2 rounded-control border border-line bg-surface/90 px-2.5 py-1.5 text-xs"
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
