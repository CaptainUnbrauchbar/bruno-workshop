// Teil anlegen, bearbeiten oder duplizieren (/item/new, /item/new?duplicate=:id, /item/:id/edit).
// Weitere Parameter beim Anlegen: ?type=filament, ?location=:id.

import { Boxes, Cylinder, PackageX } from 'lucide-react';
import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { CATEGORY_TEMPLATES, UNIT_SUGGESTIONS } from '../../shared/categories';
import { fillPercent, netWeight, numberAttribute } from '../../shared/filament';
import { formatNumber } from '../../shared/format';
import type { Item, ItemType } from '../../shared/schemas';
import { ApiError, errorMessage } from '../api/client';
import { useCategories, useCreateItem, useItems, useUpdateItem } from '../api/queries';
import { AttributeEditor } from '../components/AttributeEditor';
import { CategoryFields } from '../components/CategoryFields';
import { EmptyState } from '../components/EmptyState';
import { FillBar } from '../components/FillBar';
import { FormField, SuggestionChips, UnitInput } from '../components/FormField';
import { LocationPicker } from '../components/LocationPicker';
import { PageHeader } from '../components/PageHeader';
import { StockLevelButtons } from '../components/StockLevel';
import { ErrorState } from '../components/QueryState';
import { cn } from '../lib/cn';
import {
  changeCategory,
  changeItemType,
  collectAttributes,
  emptyForm,
  formToPayload,
  hasErrors,
  itemToForm,
  setStockMode,
  templateFor,
  type FormErrors,
  type ItemFormState,
} from '../lib/itemForm';
import { toast } from '../lib/toast';

const WEIGHT_KEYS = ['nenngewicht_g', 'leergewicht_g', 'bruttogewicht_g'];

type Mode = 'create' | 'edit';

export function ItemFormPage({ mode }: { mode: Mode }) {
  const params = useParams();
  const [search] = useSearchParams();
  const { data: items, isPending, isError, error, refetch } = useItems();

  const editId = mode === 'edit' ? Number(params.id) : null;
  const duplicateId = mode === 'create' ? Number(search.get('duplicate')) || null : null;
  const sourceId = editId ?? duplicateId;
  const source = sourceId === null ? undefined : items?.find((i) => i.id === sourceId);

  const title = mode === 'edit' ? 'Teil bearbeiten' : duplicateId ? 'Teil duplizieren' : 'Neues Teil';
  const back = mode === 'edit' && editId ? `/item/${editId}` : '/';

  if (isPending) return <PageHeader title={title} back={back} />;
  if (isError)
    return (
      <>
        <PageHeader title={title} back={back} />
        <ErrorState error={error} onRetry={() => void refetch()} />
      </>
    );
  if (sourceId !== null && !source) {
    return (
      <>
        <PageHeader title={title} back="/" />
        <EmptyState
          icon={PackageX}
          title={`Teil #${sourceId} nicht gefunden`}
          action={
            <Link to="/" className="btn btn-secondary">
              Zur Liste
            </Link>
          }
        />
      </>
    );
  }

  let initial: ItemFormState;
  if (source) initial = itemToForm(source);
  else {
    const locationParam = Number(search.get('location'));
    initial = emptyForm({
      item_type: search.get('type') === 'filament' ? 'filament' : 'part',
      location_id: Number.isInteger(locationParam) && locationParam > 0 ? locationParam : null,
    });
  }

  return (
    <ItemForm
      key={`${mode}-${sourceId ?? 'new'}`}
      mode={mode}
      title={title}
      back={back}
      initial={initial}
      original={mode === 'edit' ? source : undefined}
    />
  );
}

function Section({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn('card space-y-4 p-4', className)}>
      <h2 className="text-sm font-semibold tracking-wide text-stone-500 uppercase dark:text-stone-400">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Fehler des Servers (details[].path) den Formularfeldern zuordnen. */
function mapServerErrors(error: ApiError, state: ItemFormState): FormErrors {
  const errors: FormErrors = {};
  const templateKeys = new Set(templateFor(state)?.fields.map((f) => f.key));
  for (const detail of error.details) {
    const [head, key] = detail.path.split('.');
    if (head === 'attributes' && key && templateKeys.has(key)) errors[`fields.${key}`] = detail.message;
    else if (head && ['name', 'quantity', 'min_quantity', 'unit', 'category'].includes(head))
      errors[head] = detail.message;
  }
  return errors;
}

interface ItemFormProps {
  mode: Mode;
  title: string;
  back: string;
  initial: ItemFormState;
  original?: Item;
}

function ItemForm({ mode, title, back, initial, original }: ItemFormProps) {
  const [state, setState] = useState(initial);
  const [errors, setErrors] = useState<FormErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const create = useCreateItem();
  const update = useUpdateItem();
  const { used } = useCategories();
  const pending = create.isPending || update.isPending;

  const template = templateFor(state);
  const isFilament = state.item_type === 'filament';

  const set = <K extends keyof ItemFormState>(key: K, value: ItemFormState[K]) =>
    setState((s) => ({ ...s, [key]: value }));
  const setField = (key: string, value: string) =>
    setState((s) => ({ ...s, fields: { ...s.fields, [key]: value } }));

  const categorySuggestions = useMemo(() => {
    const names = new Map<string, string>();
    for (const t of CATEGORY_TEMPLATES)
      if (t.item_type === state.item_type) names.set(t.name.toLowerCase(), t.name);
    for (const c of used) {
      if (c.types.has(state.item_type) && !names.has(c.name.toLowerCase()))
        names.set(c.name.toLowerCase(), c.name);
    }
    const needle = state.category.trim().toLowerCase();
    const all = [...names.values()];
    const matches = needle ? all.filter((n) => n.toLowerCase().includes(needle)) : all;
    return matches.slice(0, 14);
  }, [used, state.item_type, state.category]);

  // Filament: Restgewicht und Füllstand live aus den Gewichtsfeldern.
  const { attributes: liveAttributes } = collectAttributes(state);
  const leer = numberAttribute(liveAttributes, 'leergewicht_g');
  const brutto = numberAttribute(liveAttributes, 'bruttogewicht_g');
  const nenn = numberAttribute(liveAttributes, 'nenngewicht_g');
  const computedNet =
    isFilament && leer !== undefined && brutto !== undefined ? netWeight(brutto, leer) : undefined;

  function afterSave(item: Item, next: boolean) {
    if (next) {
      toast.success(`„${item.name}“ gespeichert. Weiter mit dem nächsten Teil.`);
      // Gleiche Kategorie, gleicher Ort, gleiche Einheit und Bestandsart – nur Name und Werte leeren.
      setState((s) => ({
        ...emptyForm({ item_type: s.item_type, category: s.category, location_id: s.location_id }),
        unit: s.unit,
        stock_level: s.stock_level,
        autoStockMode: s.autoStockMode,
      }));
      setErrors({});
      window.scrollTo({ top: 0 });
      nameRef.current?.focus();
      return;
    }
    if (mode === 'edit' && location.key !== 'default') void navigate(-1);
    else void navigate(`/item/${item.id}`, { replace: true });
  }

  function save(next: boolean) {
    setServerError(null);
    const { payload, errors: found } = formToPayload(state, original);
    setErrors(found);
    if (hasErrors(found)) {
      setServerError('Bitte prüfe die markierten Felder.');
      return;
    }
    const onError = (err: unknown) => {
      if (err instanceof ApiError) setErrors(mapServerErrors(err, state));
      setServerError(errorMessage(err));
    };
    if (mode === 'edit' && original) {
      update.mutate(
        { id: original.id, patch: payload },
        { onSuccess: (item) => afterSave(item, false), onError },
      );
    } else {
      create.mutate(payload, { onSuccess: (item) => afterSave(item, next), onError });
    }
  }

  const typeOptions: { value: ItemType; label: string; icon: typeof Boxes }[] = [
    { value: 'part', label: 'Bauteil', icon: Boxes },
    { value: 'filament', label: 'Filament', icon: Cylinder },
  ];

  return (
    <form
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        save(false);
      }}
      noValidate
      className="mx-auto max-w-3xl"
    >
      <title>{`${title} · Werkstatt-Inventar`}</title>
      <PageHeader title={title} back={back} />

      <div className="space-y-4 px-3 pb-4 lg:px-6">
        <div
          role="radiogroup"
          aria-label="Art"
          className="grid grid-cols-2 gap-1 rounded-2xl bg-stone-200 p-1 dark:bg-stone-800"
        >
          {typeOptions.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={state.item_type === value}
              onClick={() => setState((s) => changeItemType(s, value))}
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

        <Section title="Grunddaten">
          <FormField label="Name" error={errors.name}>
            {(field) => (
              <input
                {...field}
                ref={nameRef}
                className={cn('input', errors.name && 'input-invalid')}
                autoFocus={mode === 'create' && !original}
                autoComplete="off"
                placeholder={isFilament ? 'z. B. PETG Schwarz' : 'z. B. Zylinderkopfschraube M3×10'}
                value={state.name}
                onChange={(e) => set('name', e.target.value)}
              />
            )}
          </FormField>

          <FormField
            label="Kategorie"
            error={errors.category}
            hint={
              !isFilament && state.category && !template
                ? 'Eigene Kategorie – ohne Vorlagenfelder.'
                : undefined
            }
          >
            {(field) => (
              <>
                <input
                  {...field}
                  className="input"
                  autoComplete="off"
                  placeholder="z. B. Schrauben"
                  value={state.category}
                  onChange={(e) => setState((s) => changeCategory(s, e.target.value))}
                />
                <SuggestionChips
                  label="Kategorie-Vorschläge"
                  options={categorySuggestions}
                  value={state.category}
                  onPick={(name) => setState((s) => changeCategory(s, name))}
                />
              </>
            )}
          </FormField>

          <FormField label="Lagerort">
            {(field) => (
              <LocationPicker
                id={field.id}
                value={state.location_id}
                onChange={(id) => set('location_id', id)}
              />
            )}
          </FormField>
        </Section>

        {isFilament ? (
          <Section title="Gewicht">
            <div className="grid gap-4 sm:grid-cols-3">
              {template?.fields
                .filter((f) => WEIGHT_KEYS.includes(f.key))
                .map((f) => (
                  <FormField key={f.key} label={f.label} error={errors[`fields.${f.key}`]}>
                    {(field) => (
                      <UnitInput
                        {...field}
                        unit="g"
                        inputMode="decimal"
                        autoComplete="off"
                        invalid={Boolean(errors[`fields.${f.key}`])}
                        value={state.fields[f.key] ?? ''}
                        onChange={(e) => setField(f.key, e.target.value)}
                      />
                    )}
                  </FormField>
                ))}
            </div>
            {computedNet !== undefined ? (
              <div className="rounded-2xl bg-stone-100 p-3 dark:bg-stone-800">
                <p className="text-sm">
                  Restgewicht <strong className="tabular-nums">{formatNumber(computedNet)} g</strong>
                  {fillPercent(computedNet, nenn) !== null && (
                    <> · {formatNumber(Math.round(fillPercent(computedNet, nenn) ?? 0))} %</>
                  )}
                </p>
                <FillBar quantity={computedNet} attributes={liveAttributes} className="mt-2" />
              </div>
            ) : (
              <FormField
                label="Restgewicht"
                error={errors.quantity}
                hint="Oder Leer- und Bruttogewicht eintragen, dann wird es berechnet."
              >
                {(field) => (
                  <UnitInput
                    {...field}
                    unit="g"
                    inputMode="decimal"
                    autoComplete="off"
                    invalid={Boolean(errors.quantity)}
                    value={state.quantity}
                    onChange={(e) => set('quantity', e.target.value)}
                  />
                )}
              </FormField>
            )}
            <FormField
              label="Mindestbestand"
              error={errors.min_quantity}
              hint="Darunter gilt die Spule als „bald leer“."
            >
              {(field) => (
                <UnitInput
                  {...field}
                  unit="g"
                  inputMode="decimal"
                  autoComplete="off"
                  invalid={Boolean(errors.min_quantity)}
                  value={state.min_quantity}
                  onChange={(e) => set('min_quantity', e.target.value)}
                />
              )}
            </FormField>
          </Section>
        ) : (
          <Section title="Bestand">
            <div
              role="radiogroup"
              aria-label="Bestand erfassen"
              className="grid grid-cols-2 gap-1 rounded-2xl bg-stone-100 p-1 dark:bg-stone-800"
            >
              {(
                [
                  ['count', 'Zählen'],
                  ['estimate', 'Schätzen'],
                ] as const
              ).map(([mode, label]) => {
                const active = (mode === 'estimate') === (state.stock_level !== null);
                return (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setState((s) => setStockMode(s, mode))}
                    className={cn(
                      'btn btn-sm min-h-12 rounded-xl',
                      active ? 'bg-white shadow-sm dark:bg-stone-950' : 'text-stone-600 dark:text-stone-400',
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            {state.stock_level !== null ? (
              <div className="space-y-2">
                <StockLevelButtons
                  value={state.stock_level}
                  onChange={(level) => setState((s) => ({ ...s, stock_level: level, autoStockMode: false }))}
                  label="Geschätzter Bestand"
                />
                <p className="muted text-sm">
                  Für Teile, die du nicht zählen willst. Bei „Wenig“ erscheint das Teil unter „Bald leer“.
                </p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-4">
                  <FormField label="Menge" error={errors.quantity}>
                    {(field) => (
                      <UnitInput
                        {...field}
                        unit={state.unit}
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder="0"
                        invalid={Boolean(errors.quantity)}
                        value={state.quantity}
                        onChange={(e) => set('quantity', e.target.value)}
                      />
                    )}
                  </FormField>
                  <FormField label="Mindestbestand" error={errors.min_quantity}>
                    {(field) => (
                      <UnitInput
                        {...field}
                        unit={state.unit}
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder="optional"
                        invalid={Boolean(errors.min_quantity)}
                        value={state.min_quantity}
                        onChange={(e) => set('min_quantity', e.target.value)}
                      />
                    )}
                  </FormField>
                </div>
                <FormField label="Einheit" error={errors.unit}>
                  {(field) => (
                    <>
                      <input
                        {...field}
                        className="input"
                        autoComplete="off"
                        maxLength={20}
                        value={state.unit}
                        onChange={(e) => set('unit', e.target.value)}
                      />
                      <SuggestionChips
                        label="Einheiten"
                        options={[...UNIT_SUGGESTIONS]}
                        value={state.unit}
                        onPick={(u) => set('unit', u)}
                      />
                    </>
                  )}
                </FormField>
              </>
            )}
          </Section>
        )}

        {template && template.fields.some((f) => !WEIGHT_KEYS.includes(f.key)) && (
          <Section title={`Eigenschaften · ${template.name}`}>
            <CategoryFields
              template={template}
              values={state.fields}
              errors={errors}
              onChange={setField}
              exclude={isFilament ? WEIGHT_KEYS : []}
            />
          </Section>
        )}

        <Section title="Weitere Attribute">
          <p className="muted -mt-2 text-sm">
            Alles, was die Vorlage nicht abdeckt, z. B. „Farbe“ oder „Länge (mm)“.
          </p>
          <AttributeEditor rows={state.extras} errors={errors} onChange={(rows) => set('extras', rows)} />
        </Section>

        <Section title="Notizen">
          <textarea
            className="input min-h-24 py-2.5"
            aria-label="Notizen"
            rows={3}
            placeholder="z. B. Bezugsquelle, Verwendung"
            value={state.notes}
            onChange={(e) => set('notes', e.target.value)}
          />
        </Section>
      </div>

      <div className="sticky bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom))] z-10 border-t border-stone-200 bg-stone-100/95 px-3 py-3 backdrop-blur-md lg:bottom-0 lg:px-6 dark:border-stone-800 dark:bg-stone-950/95">
        {serverError && (
          <p role="alert" className="mb-2 text-sm font-medium text-red-700 dark:text-red-400">
            {serverError}
          </p>
        )}
        <div className="flex gap-2">
          {mode === 'create' && (
            <button
              type="button"
              className="btn btn-secondary flex-1"
              disabled={pending}
              onClick={() => save(true)}
            >
              Speichern & nächstes
            </button>
          )}
          <button type="submit" className="btn btn-primary flex-1" disabled={pending}>
            {pending ? 'Speichere …' : 'Speichern'}
          </button>
        </div>
      </div>
    </form>
  );
}
