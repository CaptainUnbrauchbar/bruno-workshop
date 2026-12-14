// Lagerort anlegen, umbenennen oder verschieben.

import { useMemo, useState, type FormEvent } from 'react';
import type { Location } from '../../../shared/inventory/schemas';
import { ApiError, errorMessage } from '../../api/client';
import { useCreateLocation, useLocations, useUpdateLocation } from '../../api/inventory/queries';
import { moveTargets } from '../../lib/inventory/locations';
import { useT } from '../../i18n';
import { useOnline } from '../../lib/online';
import { BottomSheet } from '../BottomSheet';
import { FormField } from '../FormField';

type LocationSheetProps = {
  open: boolean;
  onClose: () => void;
  onSaved?: (location: Location) => void;
} & (
  { mode: 'create'; parentId?: number | null; initialName?: string } | { mode: 'edit'; location: Location }
);

export function LocationSheet(props: LocationSheetProps) {
  const t = useT();
  const title = props.mode === 'create' ? t.locations.createTitle : t.locations.editTitle;
  return (
    <BottomSheet open={props.open} onClose={props.onClose} title={title}>
      <LocationForm {...props} />
    </BottomSheet>
  );
}

function LocationForm(props: LocationSheetProps) {
  const t = useT();
  const { data: locations = [] } = useLocations();
  const create = useCreateLocation();
  const update = useUpdateLocation();
  const editing = props.mode === 'edit' ? props.location : null;

  const [name, setName] = useState(
    editing?.name ?? (props.mode === 'create' ? (props.initialName ?? '') : ''),
  );
  const [parentId, setParentId] = useState<number | null>(
    editing ? editing.parent_id : props.mode === 'create' ? (props.parentId ?? null) : null,
  );
  const [notes, setNotes] = useState(editing?.notes ?? '');
  const [error, setError] = useState<string | null>(null);

  const parents = useMemo(
    () => (editing ? moveTargets(locations, editing.id) : locations),
    [locations, editing],
  );
  const pending = create.isPending || update.isPending;
  const online = useOnline();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (name.trim() === '') {
      setError(t.locations.nameRequired);
      return;
    }
    const body = { name: name.trim(), parent_id: parentId, notes: notes.trim() === '' ? null : notes.trim() };
    const onSuccess = (location: Location) => {
      props.onSaved?.(location);
      props.onClose();
    };
    const onError = (err: unknown) =>
      setError(err instanceof ApiError && err.code === 'conflict' ? err.message : errorMessage(err));
    if (editing) update.mutate({ id: editing.id, patch: body }, { onSuccess, onError });
    else create.mutate(body, { onSuccess, onError });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <FormField label={t.locations.name} error={error && name.trim() === '' ? error : undefined}>
        {(field) => (
          <input
            {...field}
            className="input"
            data-autofocus
            autoComplete="off"
            placeholder={t.locations.namePlaceholder}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </FormField>
      <FormField label={t.locations.parent} hint={t.locations.parentHint}>
        {(field) => (
          <select
            {...field}
            className="input"
            value={parentId ?? ''}
            onChange={(e) => setParentId(e.target.value === '' ? null : Number(e.target.value))}
          >
            <option value="">{t.locations.noParent}</option>
            {parents.map((l) => (
              <option key={l.id} value={l.id}>
                {l.path}
              </option>
            ))}
          </select>
        )}
      </FormField>
      <FormField label={t.locations.notes}>
        {(field) => (
          <textarea
            {...field}
            className="input min-h-20 py-2.5"
            rows={2}
            placeholder={t.locations.notesPlaceholder}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        )}
      </FormField>
      {error && name.trim() !== '' && (
        <p
          role="alert"
          className="rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-300"
        >
          {error}
        </p>
      )}
      {!online && <p className="muted text-sm">{t.common.offlineHint}</p>}
      <button type="submit" className="btn btn-primary w-full" disabled={pending || !online}>
        {pending ? t.common.saving : props.mode === 'create' ? t.locations.createButton : t.common.save}
      </button>
    </form>
  );
}
