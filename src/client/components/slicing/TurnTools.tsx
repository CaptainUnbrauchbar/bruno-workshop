// The floating tools over the model in the set-up step: the axis and the step of a turn, a turn back and forth, "Face"
// (lay the model on a face) and "Auto" (OrcaSlicer lays it down itself, only on a tap). In face mode the panel says
// which face is chosen, offers the largest faces, and lays the model down on "Lay down".

import { RotateCcw, RotateCw, Scan, Sparkles } from 'lucide-react';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';
import { formatNumber } from '../../lib/format';
import { TURN_STEPS, type Axis } from '../../lib/slicing';

const AXES: readonly Axis[] = ['x', 'y', 'z'];

interface TurnToolsProps {
  axis: Axis;
  step: number;
  orient: boolean;
  onAxis: (axis: Axis) => void;
  onStep: (step: number) => void;
  onTurn: (degrees: number) => void;
  onFace: () => void;
  onAuto: () => void;
  disabled?: boolean;
}

export function TurnTools({
  axis,
  step,
  orient,
  onAxis,
  onStep,
  onTurn,
  onFace,
  onAuto,
  disabled,
}: TurnToolsProps) {
  const t = useT();
  const s = t.slicing.turn;
  const degrees = formatNumber(step);
  return (
    <div
      role="group"
      aria-label={s.label}
      className="pointer-events-auto rounded-card border border-line bg-surface p-2"
    >
      <div className="grid grid-cols-[auto_1fr] gap-2">
        <div className="seg flex p-1" role="radiogroup" aria-label={s.axis}>
          {AXES.map((a) => (
            <button
              key={a}
              type="button"
              role="radio"
              aria-checked={axis === a}
              disabled={disabled}
              onClick={() => onAxis(a)}
              className={cn(
                'seg-item figure min-h-10 w-10 text-sm uppercase',
                axis === a && 'seg-item-active',
              )}
            >
              {a}
            </button>
          ))}
        </div>
        <div className="seg grid grid-cols-4 p-1" role="radiogroup" aria-label={s.step}>
          {TURN_STEPS.map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={step === value}
              disabled={disabled}
              onClick={() => onStep(value)}
              className={cn('seg-item figure min-h-10 text-sm', step === value && 'seg-item-active')}
            >
              {formatNumber(value)}°
            </button>
          ))}
        </div>
      </div>
      <div className="mt-2 grid grid-cols-4 gap-2">
        <button
          type="button"
          className="btn btn-secondary px-2"
          disabled={disabled}
          aria-label={s.turnBy(axis.toUpperCase(), '−', degrees)}
          onClick={() => onTurn(-step)}
        >
          <RotateCcw className="size-[18px] shrink-0" aria-hidden />
          <span className="figure">{s.by('−', degrees)}</span>
        </button>
        <button
          type="button"
          className="btn btn-secondary px-2"
          disabled={disabled}
          aria-label={s.turnBy(axis.toUpperCase(), '+', degrees)}
          onClick={() => onTurn(step)}
        >
          <RotateCw className="size-[18px] shrink-0" aria-hidden />
          <span className="figure">{s.by('+', degrees)}</span>
        </button>
        <button type="button" className="btn btn-secondary px-2" disabled={disabled} onClick={onFace}>
          <Scan className="size-[18px] shrink-0" aria-hidden />
          {s.face}
        </button>
        <button
          type="button"
          className={cn('btn px-2', orient ? 'btn-tonal border-mark' : 'btn-secondary')}
          aria-pressed={orient}
          disabled={disabled}
          onClick={onAuto}
        >
          <Sparkles className="size-[18px] shrink-0" aria-hidden />
          {s.auto}
        </button>
      </div>
      {orient && <p className="muted mt-2 px-1 text-xs">{s.autoOn}</p>}
    </div>
  );
}

interface FacePanelProps {
  /** "30 × 75 mm" of the chosen face; `null`: none chosen yet. */
  chosen: string | null;
  candidates: { index: number; size: string }[];
  finding: boolean;
  selected: number | null;
  onCandidate: (index: number) => void;
  onCancel: () => void;
  onLayDown: () => void;
}

export function FacePanel({
  chosen,
  candidates,
  finding,
  selected,
  onCandidate,
  onCancel,
  onLayDown,
}: FacePanelProps) {
  const t = useT();
  const f = t.slicing.face;
  return (
    <div className="pointer-events-auto rounded-card border border-line bg-surface p-3" aria-live="polite">
      <p className="font-semibold">{chosen ? f.chosen(chosen) : f.pick}</p>
      <p className="muted mt-0.5 text-[13px]">{chosen ? f.again : f.pickHint}</p>
      {finding ? (
        <p className="muted mt-2 text-xs">{f.finding}</p>
      ) : (
        candidates.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label={f.candidates}>
            <span className="muted text-xs">{f.candidates}</span>
            {candidates.map((candidate) => (
              <button
                key={candidate.index}
                type="button"
                aria-pressed={selected === candidate.index}
                className={cn('chip figure', selected === candidate.index && 'chip-active')}
                onClick={() => onCandidate(candidate.index)}
              >
                {candidate.size}
              </button>
            ))}
          </div>
        )
      )}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          {t.common.cancel}
        </button>
        <button type="button" className="btn btn-tonal" disabled={selected === null} onClick={onLayDown}>
          {f.layDown}
        </button>
      </div>
    </div>
  );
}
