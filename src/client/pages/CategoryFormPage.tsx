// Kategorie anlegen oder bearbeiten (/categories/new, /categories/:id).
// Beim Anlegen optional ?name=…&type=filament (z. B. aus der Liste für eine nur benutzte Kategorie).

import { ArrowDown, ArrowUp, Boxes, ChevronDown, Cylinder, Plus, Tags, Trash } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  MAX_SUMMARY_KEYS,
  UNIT_SUGGESTIONS,
  isProtectedCategory,
  sameCategory,
} from '../../shared/categories';
import type { Category, CategoryPatch, FieldKind, ItemType } from '../../shared/schemas';
import { ApiError, errorMessage } from '../api/client';
import { useCategories, useCreateCategory, useDeleteCategory, useUpdateCategory } from '../api/queries';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState } from '../components/EmptyState';
import { FormField, SuggestionChips } from '../components/FormField';
import { PageHeader } from '../components/PageHeader';
import { ErrorState } from '../components/QueryState';
import {
  FIELD_KIND_LABELS,
  FIELD_UNIT_SUGGESTIONS,
  categoryToForm,
  emptyCategoryForm,
  fieldKey,
  formToCategory,
  moveField,
  newFieldDraft,
  removeField,
  toggleSummary,
  updateField,
  type CategoryFormState,
  type FieldDraft,
} from '../lib/categoryForm';
import { cn } from '../lib/cn';
import { hasErrors, type FormErrors } from '../lib/itemForm';
import { OFFLINE_HINT, useOnline } from '../lib/online';
import { toast } from '../lib/toast';
import { APP_NAME } from '../lib/appConfig';

type Mode = 'create' | 'edit';

export function CategoryFormPage({ mode }: { mode: Mode }) {
  const params = useParams();
  const [search] = useSearchParams();
  const { entries, list } = useCategories();
  const id = mode === 'edit' ? Number(params.id) : null;
  const category = id === null ? undefined : list.data?.find((c) => c.id === id);
  const title = mode === 'edit' ? 'Kategorie bearbeiten' : 'Neue Kategorie';

  if (list.isPending) return <PageHeader title={title} back="/categories" />;
  if (list.isError && !list.data) {
    return (
      <>
        <PageHeader title={title} back="/categories" />
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      </>
    );
  }
  if (mode === 'edit' && !category) {
    return (
      <>
        <PageHeader title={title} back="/categories" />
        <EmptyState
          icon={Tags}
          title={`Kategorie #${params.id} nicht gefunden`}
          action={
            <Link to="/categories" className="btn btn-secondary">
              Zu den Kategorien
            </Link>
          }
        >
          Vielleicht wurde sie gelöscht.
        </EmptyState>
      </>
    );
  }

  const initial = category
    ? categoryToForm(category)
    : emptyCategoryForm(search.get('type') === 'filament' ? 'filament' : 'part', search.get('name') ?? '');
  const itemCount = category ? (entries.find((e) => sameCategory(e.name, category.name))?.count ?? 0) : 0;

  return (
    <CategoryForm
      key={id ?? 'new'}
      title={title}
      initial={initial}
      category={category}
      itemCount={itemCount}
    />
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card space-y-4 p-4">
      <h2 className="text-sm font-semibold tracking-wide text-stone-500 uppercase dark:text-stone-400">
        {title}
      </h2>
      {children}
    </section>
  );
}

interface CategoryFormProps {
  title: string;
  initial: CategoryFormState;
  category?: Category;
  itemCount: number;
}

function CategoryForm({ title, initial, category, itemCount }: CategoryFormProps) {
  const [state, setState] = useState(initial);
  const [errors, setErrors] = useState<FormErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  // Aufgeklapptes Feld; neue Felder öffnen sich sofort.
  const [openId, setOpenId] = useState<string | null>(null);
  const [addedId, setAddedId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const create = useCreateCategory();
  const update = useUpdateCategory();
  const remove = useDeleteCategory();
  const navigate = useNavigate();
  const location = useLocation();
  const online = useOnline();
  const fixedName = category ? isProtectedCategory(category.name) : false;
  const filament = state.item_type === 'filament';
  const pending = create.isPending || update.isPending;

  function leave() {
    if (location.key !== 'default') void navigate(-1);
    else void navigate('/categories', { replace: true });
  }

  /** Fehler des Servers (`fields.<i>.<x>`, `name`, `summary.<i>`) den Formularfeldern zuordnen. */
  function mapServerErrors(error: ApiError): FormErrors {
    const mapped: FormErrors = {};
    for (const detail of error.details) {
      const [head, index, part] = detail.path.split('.');
      const draft = head === 'fields' ? state.fields[Number(index)] : undefined;
      if (draft) mapped[`field.${draft.id}.${part === 'default' ? 'default' : 'label'}`] = detail.message;
      else if (head === 'name') mapped.name = detail.message;
      else if (head === 'summary') mapped.summary = detail.message;
    }
    // 409 betrifft hier immer den Namen (gibt es schon / Standardkategorie).
    if (error.code === 'conflict') mapped.name = error.message;
    return mapped;
  }

  function save() {
    setServerError(null);
    const { payload, errors: found } = formToCategory(state);
    setErrors(found);
    if (hasErrors(found)) {
      setServerError('Bitte prüfe die markierten Felder.');
      const broken = state.fields.find((f) => found[`field.${f.id}.label`] || found[`field.${f.id}.default`]);
      if (broken) setOpenId(broken.id);
      return;
    }
    const onError = (err: unknown) => {
      if (err instanceof ApiError) setErrors(mapServerErrors(err));
      setServerError(errorMessage(err));
    };
    const onSuccess = (saved: Category) => {
      toast.success(`Kategorie „${saved.name}“ gespeichert.`);
      leave();
    };
    if (category) {
      const patch: CategoryPatch = {
        name: payload.name,
        unit: payload.unit,
        estimate: payload.estimate,
        fields: payload.fields,
        summary: payload.summary,
      };
      update.mutate({ id: category.id, patch }, { onSuccess, onError });
    } else {
      create.mutate(payload, { onSuccess, onError });
    }
  }

  function addField() {
    const draft = newFieldDraft();
    setState((s) => ({ ...s, fields: [...s.fields, draft] }));
    setOpenId(draft.id);
    setAddedId(draft.id);
  }

  const typeOptions: { value: ItemType; label: string; icon: typeof Boxes }[] = [
    { value: 'part', label: 'Bauteil', icon: Boxes },
    { value: 'filament', label: 'Filament', icon: Cylinder },
  ];

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      noValidate
      className="mx-auto max-w-3xl"
    >
      <title>{`${title} · ${APP_NAME}`}</title>
      <PageHeader title={title} subtitle={category?.name} back="/categories" />

      <div className="space-y-4 px-3 pb-4 lg:px-6">
        <Section title="Grunddaten">
          <FormField
            label="Name"
            error={errors.name}
            hint={
              fixedName
                ? 'Standardkategorie – der Name ist fest.'
                : category && itemCount > 0
                  ? itemCount === 1
                    ? 'Umbenennen ändert auch die Kategorie des zugehörigen Teils.'
                    : `Umbenennen ändert auch die Kategorie der ${itemCount} zugehörigen Teile.`
                  : undefined
            }
          >
            {(field) => (
              <input
                {...field}
                className={cn('input', errors.name && 'input-invalid')}
                autoComplete="off"
                maxLength={100}
                autoFocus={!category}
                disabled={fixedName}
                placeholder="z. B. Kabel"
                value={state.name}
                onChange={(e) => setState((s) => ({ ...s, name: e.target.value }))}
              />
            )}
          </FormField>

          {category ? (
            <p className="text-sm">
              Art: <strong>{filament ? 'Filament' : 'Bauteil'}</strong>
              <span className="muted"> · nach dem Anlegen fest</span>
            </p>
          ) : (
            <div
              role="radiogroup"
              aria-label="Art"
              className="grid grid-cols-2 gap-1 rounded-2xl bg-stone-100 p-1 dark:bg-stone-800"
            >
              {typeOptions.map(({ value, label, icon: Icon }) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={state.item_type === value}
                  onClick={() => setState((s) => ({ ...s, item_type: value }))}
                  className={cn(
                    'btn min-h-12 rounded-xl',
                    state.item_type === value
                      ? 'bg-white text-stone-900 shadow-sm dark:bg-stone-950 dark:text-stone-100'
                      : 'text-stone-600 dark:text-stone-400',
                  )}
                >
                  <Icon className="size-5" aria-hidden />
                  {label}
                </button>
              ))}
            </div>
          )}

          {filament ? (
            <p className="muted text-sm">
              Filament wird in g geführt und gewogen. Nenngewicht, Leergewicht und Bruttogewicht sind immer
              dabei und stehen deshalb nicht in der Liste unten.
            </p>
          ) : (
            <>
              <FormField label="Standard-Einheit" error={errors.unit} hint="Für neue Teile dieser Kategorie.">
                {(field) => (
                  <>
                    <input
                      {...field}
                      className="input"
                      autoComplete="off"
                      maxLength={20}
                      value={state.unit}
                      onChange={(e) => setState((s) => ({ ...s, unit: e.target.value }))}
                    />
                    <SuggestionChips
                      label="Einheiten"
                      options={[...UNIT_SUGGESTIONS]}
                      value={state.unit}
                      onPick={(unit) => setState((s) => ({ ...s, unit }))}
                    />
                  </>
                )}
              </FormField>
              <label className="flex min-h-12 cursor-pointer items-start gap-3 py-1">
                <input
                  type="checkbox"
                  className="mt-0.5 size-5 shrink-0 accent-accent-500"
                  checked={state.estimate}
                  onChange={(e) => setState((s) => ({ ...s, estimate: e.target.checked }))}
                />
                <span>
                  <span className="block font-medium">Neue Teile schätzen statt zählen</span>
                  <span className="muted block text-sm">
                    Für Kleinteile, die du nicht zählst (Wenig / Mittel / Viel).
                  </span>
                </span>
              </label>
            </>
          )}
        </Section>

        <Section title={`Felder · ${state.fields.length}`}>
          <p className="muted -mt-2 text-sm">
            Erscheinen in dieser Reihenfolge beim Anlegen eines Teils. Entfernst du ein Feld, bleiben
            vorhandene Werte bei den Teilen als weitere Attribute erhalten.
          </p>
          {state.fields.length > 0 && (
            <ul className="space-y-2">
              {state.fields.map((draft, index) => (
                <FieldEditor
                  key={draft.id}
                  draft={draft}
                  index={index}
                  total={state.fields.length}
                  open={openId === draft.id}
                  autoFocus={addedId === draft.id}
                  errors={errors}
                  inSummary={state.summary.includes(draft.id)}
                  summaryFull={state.summary.length >= MAX_SUMMARY_KEYS}
                  onToggle={() => setOpenId((o) => (o === draft.id ? null : draft.id))}
                  onChange={(changes) => setState((s) => updateField(s, draft.id, changes))}
                  onMove={(direction) => setState((s) => moveField(s, draft.id, direction))}
                  onRemove={() => setState((s) => removeField(s, draft.id))}
                  onToggleSummary={() => setState((s) => toggleSummary(s, draft.id))}
                />
              ))}
            </ul>
          )}
          {errors.summary && <p className="field-error">{errors.summary}</p>}
          <button type="button" className="btn btn-secondary w-full" onClick={addField}>
            <Plus className="size-5" aria-hidden />
            Feld hinzufügen
          </button>
        </Section>

        {category && !fixedName && (
          <button
            type="button"
            className="btn btn-ghost w-full text-red-700 dark:text-red-400"
            disabled={!online}
            onClick={() => setConfirmDelete(true)}
          >
            <Trash className="size-5" aria-hidden />
            Kategorie löschen
          </button>
        )}
      </div>

      <div className="sticky bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom))] z-10 border-t border-stone-200 bg-stone-100/95 px-3 py-3 backdrop-blur-md lg:bottom-0 lg:px-6 dark:border-stone-800 dark:bg-stone-950/95">
        {serverError && (
          <p role="alert" className="mb-2 text-sm font-medium text-red-700 dark:text-red-400">
            {serverError}
          </p>
        )}
        {!online && <p className="muted mb-2 text-sm">{OFFLINE_HINT}</p>}
        <button type="submit" className="btn btn-primary w-full" disabled={pending || !online}>
          {pending ? 'Speichere …' : 'Speichern'}
        </button>
      </div>

      {category && (
        <ConfirmDialog
          open={confirmDelete}
          title={`„${category.name}“ löschen?`}
          message={
            itemCount > 0 ? (
              <>
                {itemCount === 1 ? 'Das Teil darin kommt' : `Die ${itemCount} Teile darin kommen`} nach
                „Sonstiges“ (Filament nach „Filament“). Ihre Werte bleiben als weitere Attribute erhalten.
              </>
            ) : (
              'Kein Teil benutzt diese Kategorie.'
            )
          }
          confirmLabel="Löschen"
          pending={remove.isPending}
          onClose={() => setConfirmDelete(false)}
          onConfirm={() =>
            remove.mutate(category.id, {
              onSuccess: () => {
                toast.success(`Kategorie „${category.name}“ gelöscht.`);
                setConfirmDelete(false);
                void navigate('/categories', { replace: true });
              },
            })
          }
        />
      )}
    </form>
  );
}

interface FieldEditorProps {
  draft: FieldDraft;
  index: number;
  total: number;
  open: boolean;
  autoFocus: boolean;
  errors: FormErrors;
  inSummary: boolean;
  summaryFull: boolean;
  onToggle: () => void;
  onChange: (changes: Partial<Omit<FieldDraft, 'id' | 'fixedKey'>>) => void;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
  onToggleSummary: () => void;
}

const KINDS: FieldKind[] = ['text', 'number', 'select', 'color'];

const DEFAULT_PLACEHOLDER: Record<FieldKind, string> = {
  text: 'optional',
  number: 'optional, z. B. 1,75',
  select: 'optional, z. B. einer der Werte',
  color: 'optional, z. B. #1A1A1A',
};

function FieldEditor({
  draft,
  index,
  total,
  open,
  autoFocus,
  errors,
  inSummary,
  summaryFull,
  onToggle,
  onChange,
  onMove,
  onRemove,
  onToggleSummary,
}: FieldEditorProps) {
  const key = fieldKey(draft);
  const labelError = errors[`field.${draft.id}.label`];
  const defaultError = errors[`field.${draft.id}.default`];
  const meta = [
    FIELD_KIND_LABELS[draft.kind],
    draft.kind === 'number' && draft.unit.trim() ? draft.unit.trim() : null,
    inSummary ? 'auf der Karte' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <li className="rounded-xl border border-stone-200 dark:border-stone-800">
      <button
        type="button"
        className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left"
        aria-expanded={open}
        onClick={onToggle}
      >
        <span className="muted w-5 shrink-0 text-right text-sm tabular-nums">{index + 1}.</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{draft.label.trim() || 'Neues Feld'}</span>
          <span
            className={cn(
              'block truncate text-xs',
              labelError || defaultError ? 'text-red-700 dark:text-red-400' : 'muted',
            )}
          >
            {labelError || defaultError ? 'Bitte prüfen' : meta}
          </span>
        </span>
        <ChevronDown
          className={cn('muted size-5 shrink-0 transition-transform', open && 'rotate-180')}
          aria-hidden
        />
      </button>

      {open && (
        <div className="space-y-4 border-t border-stone-200 p-3 dark:border-stone-800">
          <FormField label="Bezeichnung" error={labelError}>
            {(field) => (
              <input
                {...field}
                className={cn('input', labelError && 'input-invalid')}
                autoComplete="off"
                autoFocus={autoFocus}
                maxLength={60}
                placeholder="z. B. Länge"
                value={draft.label}
                onChange={(e) => onChange({ label: e.target.value })}
              />
            )}
          </FormField>

          <div>
            <p className="label" id={`${draft.id}-kind`}>
              Typ
            </p>
            <div
              role="radiogroup"
              aria-labelledby={`${draft.id}-kind`}
              className="grid grid-cols-4 gap-1 rounded-2xl bg-stone-100 p-1 dark:bg-stone-800"
            >
              {KINDS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  role="radio"
                  aria-checked={draft.kind === kind}
                  onClick={() => onChange({ kind })}
                  className={cn(
                    'btn min-h-12 rounded-xl px-1 text-sm',
                    draft.kind === kind
                      ? 'bg-white text-stone-900 shadow-sm dark:bg-stone-950 dark:text-stone-100'
                      : 'text-stone-600 dark:text-stone-400',
                  )}
                >
                  {FIELD_KIND_LABELS[kind]}
                </button>
              ))}
            </div>
            <p className="muted mt-1 text-sm">
              {draft.kind === 'select'
                ? 'Werte zum Antippen; freie Eingabe bleibt möglich.'
                : draft.kind === 'color'
                  ? 'Farbwähler mit Hex-Wert, z. B. für Filament.'
                  : draft.kind === 'number'
                    ? 'Zahl, Komma oder Punkt; optional mit Einheit.'
                    : 'Beliebiger Text; schon benutzte Werte werden vorgeschlagen.'}
            </p>
          </div>

          {draft.kind === 'number' && (
            <FormField label="Einheit" hint="optional">
              {(field) => (
                <>
                  <input
                    {...field}
                    className="input"
                    autoComplete="off"
                    maxLength={20}
                    value={draft.unit}
                    onChange={(e) => onChange({ unit: e.target.value })}
                  />
                  <SuggestionChips
                    label="Einheiten"
                    options={[...FIELD_UNIT_SUGGESTIONS]}
                    value={draft.unit}
                    onPick={(unit) => onChange({ unit })}
                  />
                </>
              )}
            </FormField>
          )}

          {draft.kind === 'select' && (
            <FormField label="Auswahlwerte" hint="Einer pro Zeile.">
              {(field) => (
                <textarea
                  {...field}
                  className="input min-h-28 py-2.5"
                  rows={4}
                  placeholder={'z. B.\nEdelstahl A2\nMessing'}
                  value={draft.options}
                  onChange={(e) => onChange({ options: e.target.value })}
                />
              )}
            </FormField>
          )}

          <FormField label="Vorbelegung" error={defaultError} hint="Wird bei neuen Teilen schon eingetragen.">
            {(field) => (
              <input
                {...field}
                className={cn('input', defaultError && 'input-invalid')}
                autoComplete="off"
                inputMode={draft.kind === 'number' ? 'decimal' : undefined}
                placeholder={DEFAULT_PLACEHOLDER[draft.kind]}
                value={draft.defaultValue}
                onChange={(e) => onChange({ defaultValue: e.target.value })}
              />
            )}
          </FormField>

          <label className="flex min-h-12 cursor-pointer items-center gap-3">
            <input
              type="checkbox"
              className="size-5 shrink-0 accent-accent-500"
              checked={inSummary}
              disabled={!inSummary && summaryFull}
              onChange={onToggleSummary}
            />
            <span>
              Auf der Karte zeigen
              {!inSummary && summaryFull && (
                <span className="muted block text-sm">Schon {MAX_SUMMARY_KEYS} Felder auf der Karte.</span>
              )}
            </span>
          </label>

          <p className="muted text-xs break-all">
            Schlüssel: <code>{key ?? '–'}</code>
            {draft.fixedKey && ' · bleibt fest, damit vorhandene Werte zugeordnet bleiben'}
          </p>

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              className="btn btn-secondary px-2"
              disabled={index === 0}
              onClick={() => onMove(-1)}
              aria-label="Feld nach oben"
            >
              <ArrowUp className="size-5" aria-hidden />
              <span className="max-sm:sr-only">Nach oben</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary px-2"
              disabled={index === total - 1}
              onClick={() => onMove(1)}
              aria-label="Feld nach unten"
            >
              <ArrowDown className="size-5" aria-hidden />
              <span className="max-sm:sr-only">Nach unten</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost px-2 text-red-700 dark:text-red-400"
              onClick={onRemove}
              aria-label="Feld entfernen"
            >
              <Trash className="size-5" aria-hidden />
              <span className="max-sm:sr-only">Entfernen</span>
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
