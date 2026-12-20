// Create or edit a category (/categories/new, /categories/:id).
// When creating, optionally ?name=…&type=filament (e.g. from the list, for a category that items use but
// that has not been created yet).

import { Boxes, ChevronDown, Cylinder, Tags, Wrench } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  FILAMENT_CATEGORY,
  MAX_SUMMARY_KEYS,
  isProtectedCategory,
  sameCategory,
  unitSuggestions,
} from '../../../shared/inventory/categories';
import { CATEGORY_NAME_MAX_LENGTH, SLICER_PRESET_MAX_LENGTH } from '../../../shared/inventory/limits';
import type { Category, CategoryPatch, FieldKind, ItemType } from '../../../shared/inventory/schemas';
import { ApiError, errorMessage } from '../../api/client';
import {
  useCategories,
  useCreateCategory,
  useDeleteCategory,
  useUpdateCategory,
} from '../../api/inventory/queries';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState } from '../../components/EmptyState';
import { FormField, SuggestionChips } from '../../components/FormField';
import { PageHeader } from '../../components/PageHeader';
import { ErrorState } from '../../components/QueryState';
import {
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
  withFilamentFields,
  type CategoryFormState,
  type FieldDraft,
} from '../../lib/inventory/categoryForm';
import { cn } from '../../lib/cn';
import { hasErrors, type FormErrors } from '../../lib/inventory/itemForm';
import { useLanguage, useT } from '../../i18n';
import { appName } from '../../lib/appConfig';
import { categoryName } from '../../lib/inventory/categoryName';
import { useOnline } from '../../lib/online';
import { toast } from '../../lib/toast';

type Mode = 'create' | 'edit';

export function CategoryFormPage({ mode }: { mode: Mode }) {
  const t = useT();
  const params = useParams();
  const [search] = useSearchParams();
  const { entries, list } = useCategories();
  const id = mode === 'edit' ? Number(params.id) : null;
  const category = id === null ? undefined : list.data?.find((c) => c.id === id);
  const title = mode === 'edit' ? t.categoryForm.editTitle : t.categories.new;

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
          title={t.categoryForm.notFound(params.id ?? '')}
          action={
            <Link to="/categories" className="btn btn-secondary">
              {t.categoryForm.toList}
            </Link>
          }
        >
          {t.categoryForm.maybeDeleted}
        </EmptyState>
      </>
    );
  }

  const typeParam = search.get('type');
  // A new filament category starts with the fields of the built-in “Filament”.
  const builtinFilament = list.data?.find((c) => sameCategory(c.name, FILAMENT_CATEGORY));
  const initial = category
    ? categoryToForm(category)
    : withFilamentFields(
        emptyCategoryForm(
          typeParam === 'filament' || typeParam === 'tool' ? typeParam : 'part',
          search.get('name') ?? '',
        ),
        builtinFilament,
      );
  const itemCount = category ? (entries.find((e) => sameCategory(e.name, category.name))?.count ?? 0) : 0;

  return (
    <CategoryForm
      key={id ?? 'new'}
      title={title}
      initial={initial}
      category={category}
      itemCount={itemCount}
      builtinFilament={builtinFilament}
    />
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card space-y-4 p-4">
      <h2 className="section-title px-0">{title}</h2>
      {children}
    </section>
  );
}

interface CategoryFormProps {
  title: string;
  initial: CategoryFormState;
  category?: Category;
  itemCount: number;
  /** The built-in category “Filament”, whose fields a new filament category starts with. */
  builtinFilament?: Category;
}

function CategoryForm({ title, initial, category, itemCount, builtinFilament }: CategoryFormProps) {
  const t = useT();
  const language = useLanguage();
  const [state, setState] = useState(initial);
  const [errors, setErrors] = useState<FormErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  // The expanded field; new fields open at once.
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

  /** Map the server's errors (`fields.<i>.<x>`, `name`, `summary.<i>`) to the form fields. */
  function mapServerErrors(error: ApiError): FormErrors {
    const mapped: FormErrors = {};
    for (const detail of error.details) {
      const [head, index, part] = detail.path.split('.');
      const draft = head === 'fields' ? state.fields[Number(index)] : undefined;
      if (draft) mapped[`field.${draft.id}.${part === 'default' ? 'default' : 'label'}`] = detail.message;
      else if (head === 'name') mapped.name = detail.message;
      else if (head === 'summary') mapped.summary = detail.message;
      else if (head === 'slicer_preset') mapped.slicer_preset = detail.message;
    }
    // Here a 409 is always about the name (exists already / built-in category).
    if (error.code === 'conflict') mapped.name = error.message;
    return mapped;
  }

  function save() {
    setServerError(null);
    const { payload, errors: found } = formToCategory(state);
    setErrors(found);
    if (hasErrors(found)) {
      setServerError(t.common.checkFields);
      const broken = state.fields.find((f) => found[`field.${f.id}.label`] || found[`field.${f.id}.default`]);
      if (broken) setOpenId(broken.id);
      return;
    }
    const onError = (err: unknown) => {
      if (err instanceof ApiError) setErrors(mapServerErrors(err));
      setServerError(errorMessage(err));
    };
    const onSuccess = (saved: Category) => {
      toast.success(t.categoryForm.saved(categoryName(saved.name)));
      leave();
    };
    if (category) {
      const patch: CategoryPatch = {
        name: payload.name,
        unit: payload.unit,
        estimate: payload.estimate,
        fields: payload.fields,
        summary: payload.summary,
        slicer_preset: payload.slicer_preset ?? null,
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
    { value: 'part', label: t.categoryForm.typePart, icon: Boxes },
    { value: 'filament', label: t.categoryForm.typeFilament, icon: Cylinder },
    { value: 'tool', label: t.categoryForm.typeTool, icon: Wrench },
  ];
  const typeLabel: Record<ItemType, string> = {
    part: t.categoryForm.typePart,
    filament: t.categoryForm.typeFilament,
    tool: t.categoryForm.typeTool,
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      noValidate
      className="max-w-3xl"
    >
      <title>{`${title} · ${appName()}`}</title>
      <PageHeader title={title} subtitle={category && categoryName(category.name)} back="/categories" />

      <div className="space-y-4 px-3 pb-4 lg:px-6">
        <Section title={t.categoryForm.basics}>
          <FormField
            label={t.categoryForm.name}
            error={errors.name}
            hint={
              fixedName
                ? t.categoryForm.fixedName
                : category && itemCount > 0
                  ? itemCount === 1
                    ? t.categoryForm.renameOne
                    : t.categoryForm.renameMany(itemCount)
                  : undefined
            }
          >
            {(field) => (
              <input
                {...field}
                className={cn('input', errors.name && 'input-invalid')}
                autoComplete="off"
                maxLength={CATEGORY_NAME_MAX_LENGTH}
                autoFocus={!category}
                disabled={fixedName}
                placeholder={t.categoryForm.namePlaceholder}
                value={fixedName ? categoryName(state.name) : state.name}
                onChange={(e) => setState((s) => ({ ...s, name: e.target.value }))}
              />
            )}
          </FormField>

          {category ? (
            <p className="text-sm">
              {t.categoryForm.typeLabel} <strong>{typeLabel[state.item_type]}</strong>
              <span className="muted"> {t.categoryForm.typeFixed}</span>
            </p>
          ) : (
            <div
              role="radiogroup"
              aria-label={t.categoryForm.type}
              className="grid grid-cols-3 gap-0.5 seg p-[3px]"
            >
              {typeOptions.map(({ value, label, icon: Icon }) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={state.item_type === value}
                  onClick={() =>
                    setState((s) => withFilamentFields({ ...s, item_type: value }, builtinFilament))
                  }
                  className={cn('btn min-h-12', state.item_type === value ? 'seg-item-active' : 'seg-item')}
                >
                  <Icon className="size-5" aria-hidden />
                  {label}
                </button>
              ))}
            </div>
          )}

          {filament ? (
            <>
              <p className="muted text-sm">{t.categoryForm.filamentInfo}</p>
              <FormField
                label={t.categoryForm.slicerPreset}
                error={errors.slicer_preset}
                hint={t.categoryForm.slicerPresetHint}
              >
                {(field) => (
                  <input
                    {...field}
                    className={cn('input', errors.slicer_preset && 'input-invalid')}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    maxLength={SLICER_PRESET_MAX_LENGTH}
                    placeholder={t.categoryForm.slicerPresetPlaceholder}
                    value={state.slicer_preset}
                    onChange={(e) => setState((s) => ({ ...s, slicer_preset: e.target.value }))}
                  />
                )}
              </FormField>
            </>
          ) : (
            <>
              <FormField
                label={t.categoryForm.defaultUnit}
                error={errors.unit}
                hint={t.categoryForm.defaultUnitHint}
              >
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
                      label={t.categoryForm.units}
                      options={unitSuggestions(language)}
                      value={state.unit}
                      onPick={(unit) => setState((s) => ({ ...s, unit }))}
                    />
                  </>
                )}
              </FormField>
              {state.item_type === 'part' && (
                <label className="flex min-h-12 cursor-pointer items-start gap-3 py-1">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-5 shrink-0 accent-accent"
                    checked={state.estimate}
                    onChange={(e) => setState((s) => ({ ...s, estimate: e.target.checked }))}
                  />
                  <span>
                    <span className="block font-medium">{t.categoryForm.estimate}</span>
                    <span className="muted block text-sm">{t.categoryForm.estimateHint}</span>
                  </span>
                </label>
              )}
            </>
          )}
        </Section>

        <Section title={t.categoryForm.fields(state.fields.length)}>
          <p className="muted -mt-2 text-sm">{t.categoryForm.fieldsHint}</p>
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
            {t.categoryForm.addField}
          </button>
        </Section>

        {category && !fixedName && (
          <button
            type="button"
            className="btn btn-ghost w-full text-bad"
            disabled={!online}
            onClick={() => setConfirmDelete(true)}
          >
            {t.categoryForm.delete}
          </button>
        )}
      </div>

      <div className="sticky bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom))] z-10 border-t border-stone-200 bg-stone-100/95 px-3 py-3 backdrop-blur-md lg:bottom-0 lg:px-6 dark:border-stone-800 dark:bg-stone-950/95">
        {serverError && (
          <p role="alert" className="mb-2 text-sm font-medium text-bad">
            {serverError}
          </p>
        )}
        {!online && <p className="muted mb-2 text-sm">{t.common.offlineHint}</p>}
        <button type="submit" className="btn btn-primary w-full" disabled={pending || !online}>
          {pending ? t.common.saving : t.common.save}
        </button>
      </div>

      {category && (
        <ConfirmDialog
          open={confirmDelete}
          title={t.categoryForm.deleteTitle(category.name)}
          message={itemCount > 0 ? t.categoryForm.deleteItems(itemCount) : t.categoryForm.unused}
          confirmLabel={t.common.delete}
          pending={remove.isPending}
          onClose={() => setConfirmDelete(false)}
          onConfirm={() =>
            remove.mutate(category.id, {
              onSuccess: () => {
                toast.success(t.categoryForm.deleted(category.name));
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

const KINDS: FieldKind[] = ['text', 'number', 'range', 'select', 'color'];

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
  const t = useT();
  const key = fieldKey(draft);
  const labelError = errors[`field.${draft.id}.label`];
  const defaultError = errors[`field.${draft.id}.default`];
  const meta = [
    t.categoryForm.kinds[draft.kind],
    (draft.kind === 'number' || draft.kind === 'range') && draft.unit.trim() ? draft.unit.trim() : null,
    inSummary ? t.categoryForm.onCard : null,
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
          <span className="block truncate font-medium">{draft.label.trim() || t.categoryForm.newField}</span>
          <span className={cn('block truncate text-xs', labelError || defaultError ? 'text-bad' : 'muted')}>
            {labelError || defaultError ? t.categoryForm.check : meta}
          </span>
        </span>
        <ChevronDown
          className={cn('muted size-5 shrink-0 transition-transform', open && 'rotate-180')}
          aria-hidden
        />
      </button>

      {open && (
        <div className="space-y-4 border-t border-stone-200 p-3 dark:border-stone-800">
          <FormField label={t.categoryForm.label} error={labelError}>
            {(field) => (
              <input
                {...field}
                className={cn('input', labelError && 'input-invalid')}
                autoComplete="off"
                autoFocus={autoFocus}
                maxLength={60}
                placeholder={t.categoryForm.labelPlaceholder}
                value={draft.label}
                onChange={(e) => onChange({ label: e.target.value })}
              />
            )}
          </FormField>

          <div>
            <p className="label" id={`${draft.id}-kind`}>
              {t.categoryForm.type}
            </p>
            <div
              role="radiogroup"
              aria-labelledby={`${draft.id}-kind`}
              className="grid grid-cols-3 gap-0.5 seg p-[3px]"
            >
              {KINDS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  role="radio"
                  aria-checked={draft.kind === kind}
                  onClick={() => onChange({ kind })}
                  className={cn(
                    'btn min-h-12 px-1 text-sm',
                    draft.kind === kind ? 'seg-item-active' : 'seg-item',
                  )}
                >
                  {t.categoryForm.kinds[kind]}
                </button>
              ))}
            </div>
            <p className="muted mt-1 text-sm">{t.categoryForm.kindHints[draft.kind]}</p>
          </div>

          {(draft.kind === 'number' || draft.kind === 'range') && (
            <FormField label={t.categoryForm.unit} hint={t.categoryForm.optional}>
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
                    label={t.categoryForm.units}
                    options={[...FIELD_UNIT_SUGGESTIONS]}
                    value={draft.unit}
                    onPick={(unit) => onChange({ unit })}
                  />
                </>
              )}
            </FormField>
          )}

          {draft.kind === 'select' && (
            <FormField label={t.categoryForm.options} hint={t.categoryForm.optionsHint}>
              {(field) => (
                <textarea
                  {...field}
                  className="input min-h-28 py-2.5"
                  rows={4}
                  placeholder={t.categoryForm.optionsPlaceholder}
                  value={draft.options}
                  onChange={(e) => onChange({ options: e.target.value })}
                />
              )}
            </FormField>
          )}

          <FormField label={t.categoryForm.default} error={defaultError} hint={t.categoryForm.defaultHint}>
            {(field) => (
              <input
                {...field}
                className={cn('input', defaultError && 'input-invalid')}
                autoComplete="off"
                inputMode={draft.kind === 'number' ? 'decimal' : undefined}
                placeholder={t.categoryForm.placeholders[draft.kind]}
                value={draft.defaultValue}
                onChange={(e) => onChange({ defaultValue: e.target.value })}
              />
            )}
          </FormField>

          <label className="flex min-h-12 cursor-pointer items-center gap-3">
            <input
              type="checkbox"
              className="size-5 shrink-0 accent-accent"
              checked={inSummary}
              disabled={!inSummary && summaryFull}
              onChange={onToggleSummary}
            />
            <span>
              {t.categoryForm.showOnCard}
              {!inSummary && summaryFull && (
                <span className="muted block text-sm">{t.categoryForm.cardFull(MAX_SUMMARY_KEYS)}</span>
              )}
            </span>
          </label>

          <p className="muted text-xs break-all">
            {t.categoryForm.key} <code>{key ?? '–'}</code>
            {draft.fixedKey && t.categoryForm.keyFixed}
          </p>

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              className="btn btn-secondary px-2"
              disabled={index === 0}
              onClick={() => onMove(-1)}
              aria-label={t.categoryForm.moveUp}
            >
              <span className="max-sm:sr-only">{t.categoryForm.up}</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary px-2"
              disabled={index === total - 1}
              onClick={() => onMove(1)}
              aria-label={t.categoryForm.moveDown}
            >
              <span className="max-sm:sr-only">{t.categoryForm.down}</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost px-2 text-bad"
              onClick={onRemove}
              aria-label={t.categoryForm.removeField}
            >
              <span className="max-sm:sr-only">{t.categoryForm.remove}</span>
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
