// How often the model, or the whole plate of a project, lies on the bed: OrcaSlicer arranges the copies itself, and
// the bridge refuses a result in which not all of them found room (`copies_do_not_fit`, with how many do). Only shown
// for a bridge that takes several (`max_copies`).

import { Minus, Plus } from 'lucide-react';
import { useId, useState } from 'react';
import { useT } from '../../i18n';
import { formatNumber } from '../../lib/format';

interface CountFieldProps {
  id?: string;
  value: number;
  min: number;
  max: number;
  /** What the buttons do, and the field's name where no label stands beside it. */
  labels: { less: string; more: string; field?: string };
  describedBy?: string;
  onChange: (count: number) => void;
}

/** A number of pieces: typed, or one less and one more. */
export function CountField({ id, value, min, max, labels, describedBy, onChange }: CountFieldProps) {
  /** What is being typed, until it is left: the field may be empty meanwhile. */
  const [draft, setDraft] = useState<string | null>(null);
  const step = (by: number) => {
    setDraft(null);
    onChange(Math.min(max, Math.max(min, value + by)));
  };
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        className="btn btn-secondary btn-icon"
        aria-label={labels.less}
        disabled={value <= min}
        onClick={() => step(-1)}
      >
        <Minus className="size-5" aria-hidden />
      </button>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        className="input figure w-16 text-center"
        value={draft ?? String(value)}
        aria-label={labels.field}
        aria-describedby={describedBy}
        onFocus={(event) => event.target.select()}
        onChange={(event) => {
          const typed = event.target.value.replace(/\D/g, '').slice(0, 4);
          const count = Math.min(max, Number(typed));
          const taken = typed !== '' && count >= min;
          setDraft(taken ? String(count) : '');
          if (taken) onChange(count);
        }}
        onBlur={() => setDraft(null)}
      />
      <button
        type="button"
        className="btn btn-secondary btn-icon"
        aria-label={labels.more}
        disabled={value >= max}
        onClick={() => step(1)}
      >
        <Plus className="size-5" aria-hidden />
      </button>
    </div>
  );
}

interface CopiesProps {
  value: number;
  max: number;
  /** How many the request asks for. */
  wished: number;
  /** A project's plate with several objects: all of them are copied together. */
  wholePlate: boolean;
  onChange: (copies: number) => void;
  /** A row of the phone's dock instead of a section of the desktop column. */
  row?: boolean;
}

export function Copies({ value, max, wished, wholePlate, onChange, row = false }: CopiesProps) {
  const t = useT();
  const c = t.slicing.copies;
  const id = useId();
  const hints = [
    wished > 1 && c.wished(formatNumber(wished)),
    wholePlate && c.wholePlate,
    value > 1 && c.arranged,
  ].filter((hint) => hint !== false);
  return (
    <div className={row ? 'space-y-1 px-4 py-3' : 'space-y-2'}>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className={row ? 'lbl' : 'section-title'}>
          {c.title}
        </label>
        <CountField
          id={id}
          value={value}
          min={1}
          max={max}
          labels={{ less: c.less, more: c.more }}
          describedBy={hints.length > 0 ? `${id}-hint` : undefined}
          onChange={onChange}
        />
      </div>
      {hints.length > 0 && (
        <p id={`${id}-hint`} className="muted text-xs">
          {hints.join(' · ')}
        </p>
      )}
    </div>
  );
}
