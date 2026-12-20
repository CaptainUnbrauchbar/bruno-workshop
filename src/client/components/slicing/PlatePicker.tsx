// The build plate on the bed, in the slicing set-up: the bridge slices for the plate the queue knows
// (`GET /api/plate`'s type) and refuses a slicing while it is not set, so the set-up shows it and lets the admin set
// it (`PUT /api/plate/type`, the same call as the plate card of the printer view). Setting the type never confirms
// the plate as clear.

import { LoaderCircle } from 'lucide-react';
import { useId } from 'react';
import { PLATE_TYPE_NAMES, PLATE_TYPES, type PlateType } from '../../../shared/printer';
import { useT } from '../../i18n';
import { isPlateType, plateTypeLabel } from '../../lib/bridgeQueue';
import { cn } from '../../lib/cn';

interface PlatePickerProps {
  /** The plate type the bridge knows; `null` while not set. */
  value: string | null;
  pending: boolean;
  onChange: (type: PlateType) => void;
  /** A row of the phone's dock instead of a section of the desktop column. */
  row?: boolean;
}

export function PlatePicker({ value, pending, onChange, row = false }: PlatePickerProps) {
  const t = useT();
  const p = t.slicing.plate;
  const id = useId();
  const select = (
    <select
      id={id}
      className={cn('input', row && 'w-auto max-w-[60%]', value === null && 'border-warn')}
      value={value ?? ''}
      disabled={pending}
      aria-describedby={value === null ? `${id}-needed` : undefined}
      onChange={(event) => {
        if (isPlateType(event.target.value)) onChange(event.target.value);
      }}
    >
      {value === null && (
        <option value="" disabled>
          {p.choose}
        </option>
      )}
      {PLATE_TYPES.map((type) => (
        <option key={type} value={type}>
          {PLATE_TYPE_NAMES[type]}
        </option>
      ))}
      {value !== null && !isPlateType(value) && <option value={value}>{plateTypeLabel(value, t)}</option>}
    </select>
  );
  const needed = value === null && (
    <p id={`${id}-needed`} className="text-xs text-warn">
      {p.needed}
    </p>
  );
  const label = (
    <label htmlFor={id} className="lbl flex items-center gap-1.5">
      <span>{p.title}</span>
      {pending && <LoaderCircle className="size-3.5 animate-spin text-muted" aria-hidden />}
    </label>
  );
  if (row) {
    return (
      <div className="space-y-1 px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          {label}
          {select}
        </div>
        {needed}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {label}
      {select}
      {needed}
      <p className="muted text-xs">{p.hint}</p>
    </div>
  );
}
