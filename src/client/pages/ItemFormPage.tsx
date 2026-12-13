// Teil anlegen, bearbeiten oder duplizieren (/item/new, /item/new?duplicate=:id, /item/:id/edit).
// Weitere Parameter beim Anlegen: ?type=filament, ?location=:id.

import { Boxes, Cylinder, LoaderCircle, PackageX, Trash, WandSparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { FILAMENT_WEIGHT_KEYS, UNIT_SUGGESTIONS, type CategoryIndex } from '../../shared/categories';
import { fillPercent, netWeight, numberAttribute } from '../../shared/filament';
import { formatNumber, parseNumber } from '../../shared/format';
import { imageUrl } from '../../shared/images';
import { SPOOL_SIZES_G, formatPrice, pricePerKg, stockValue } from '../../shared/price';
import { spoolsFor } from '../../shared/spools';
import type { Item, ItemType } from '../../shared/schemas';
import { ApiError, errorMessage } from '../api/client';
import {
  useCategories,
  useCreateItem,
  useDeleteImage,
  useItems,
  useUpdateItem,
  useUploadImage,
} from '../api/queries';
import { AttributeEditor } from '../components/AttributeEditor';
import { CategoryFields } from '../components/CategoryFields';
import { EmptyState } from '../components/EmptyState';
import { FillBar } from '../components/FillBar';
import { FormField, SuggestionChips, UnitInput } from '../components/FormField';
import { ImagePicker } from '../components/ImagePicker';
import { LocationPicker } from '../components/LocationPicker';
import { PageHeader } from '../components/PageHeader';
import { StockLevelButtons } from '../components/StockLevel';
import { ErrorState } from '../components/QueryState';
import { cn } from '../lib/cn';
import { compressImage, formatKb } from '../lib/image';
import {
  changeCategory,
  changeField,
  changeItemType,
  changeName,
  collectAttributes,
  effectiveName,
  emptyForm,
  fieldSuggestions,
  formToPayload,
  generatedName,
  hasErrors,
  itemToForm,
  pickSpoolWeight,
  resetAutoName,
  setStockMode,
  templateFor,
  type FormErrors,
  type ItemFormState,
} from '../lib/itemForm';
import { OFFLINE_HINT, useOnline } from '../lib/online';
import { toast } from '../lib/toast';
import { APP_NAME } from '../lib/appConfig';

type Mode = 'create' | 'edit';

export function ItemFormPage({ mode }: { mode: Mode }) {
  const params = useParams();
  const [search] = useSearchParams();
  const { data: items, isPending, isError, error, refetch } = useItems();
  const { index, list: categories } = useCategories();

  const editId = mode === 'edit' ? Number(params.id) : null;
  const duplicateId = mode === 'create' ? Number(search.get('duplicate')) || null : null;
  const sourceId = editId ?? duplicateId;
  const source = sourceId === null ? undefined : items?.find((i) => i.id === sourceId);

  const title = mode === 'edit' ? 'Teil bearbeiten' : duplicateId ? 'Teil duplizieren' : 'Neues Teil';
  const back = mode === 'edit' && editId ? `/item/${editId}` : '/';

  // Ohne Kategorien fehlen Felder und Standardwerte. Schlägt das Laden fehl (offline ohne Cache), geht es ohne.
  if (isPending || categories.isLoading) return <PageHeader title={title} back={back} />;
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
  if (source) initial = itemToForm(index, source);
  else {
    const locationParam = Number(search.get('location'));
    initial = emptyForm(index, {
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
function mapServerErrors(index: CategoryIndex, error: ApiError, state: ItemFormState): FormErrors {
  const errors: FormErrors = {};
  const templateKeys = new Set(templateFor(index, state)?.fields.map((f) => f.key));
  for (const detail of error.details) {
    const [head, key] = detail.path.split('.');
    if (head === 'attributes' && key && templateKeys.has(key)) errors[`fields.${key}`] = detail.message;
    else if (head && ['name', 'quantity', 'min_quantity', 'unit', 'category', 'price'].includes(head))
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
  const uploadImage = useUploadImage();
  const deleteImage = useDeleteImage();
  const { entries, index } = useCategories();
  const { data: items } = useItems();
  const online = useOnline();
  // Foto: wird beim Auswählen verkleinert und erst nach dem Speichern des Teils hochgeladen.
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const pending = create.isPending || update.isPending || finishing;

  useEffect(
    () => () => {
      if (photo) URL.revokeObjectURL(photo.url);
    },
    [photo],
  );

  async function pickPhoto(file: File) {
    setPhotoBusy(true);
    try {
      const blob = await compressImage(file);
      setPhoto({ blob, url: URL.createObjectURL(blob) });
      setRemovePhoto(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Das Foto konnte nicht verarbeitet werden.');
    } finally {
      setPhotoBusy(false);
    }
  }

  const existingPhoto = !removePhoto && original?.image_key ? imageUrl(original.image_key) : null;
  const photoPreview = photo?.url ?? existingPhoto;

  const template = templateFor(index, state);
  const isFilament = state.item_type === 'filament';
  const isNewCategory = state.category.trim() !== '' && !index.find(state.category);
  const hasManufacturer = template?.fields.some((f) => f.key === 'hersteller') ?? false;
  // Filament: Name aus Material, Zusatz und Farbe, solange man ihn nicht selbst ändert.
  const builtName = generatedName(state);
  const offerAutoName = isFilament && !state.autoName && builtName !== '' && builtName !== state.name.trim();
  const nameHint = !isFilament
    ? undefined
    : state.autoName
      ? 'Entsteht aus Material, Zusatz und Farbe. Für eine Ausnahme einfach überschreiben.'
      : offerAutoName
        ? 'Eigener Name, folgt nicht mehr Material, Zusatz und Farbe.'
        : undefined;

  const set = <K extends keyof ItemFormState>(key: K, value: ItemFormState[K]) =>
    setState((s) => ({ ...s, [key]: value }));
  const setField = (key: string, value: string) => setState((s) => changeField(s, key, value));

  // Passende Kategorien: meistbenutzte zuerst, dann alphabetisch.
  const categorySuggestions = useMemo(() => {
    const needle = state.category.trim().toLowerCase();
    return entries
      .filter((e) => (e.category ? e.category.item_type === state.item_type : e.types.has(state.item_type)))
      .filter((e) => needle === '' || e.name.toLowerCase().includes(needle))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'de'))
      .map((e) => e.name)
      .slice(0, 14);
  }, [entries, state.item_type, state.category]);

  const suggestions = useMemo(
    () => fieldSuggestions(items ?? [], template, state.item_type),
    [items, template, state.item_type],
  );

  // Filament: Restgewicht und Füllstand live aus den Gewichtsfeldern.
  const { attributes: liveAttributes } = collectAttributes(index, state);
  const leer = numberAttribute(liveAttributes, 'leergewicht_g');
  const brutto = numberAttribute(liveAttributes, 'bruttogewicht_g');
  const nenn = numberAttribute(liveAttributes, 'nenngewicht_g');
  const computedNet =
    isFilament && leer !== undefined && brutto !== undefined ? netWeight(brutto, leer) : undefined;

  // Kosten live: Preis je kg (Filament) und Wert des Bestands.
  const livePrice = parseNumber(state.price);
  const priceValid = livePrice !== null && livePrice >= 0 ? livePrice : null;
  const perKg = isFilament ? pricePerKg(priceValid, nenn) : null;
  const liveValue = stockValue({
    item_type: state.item_type,
    price: priceValid,
    quantity: computedNet ?? parseNumber(state.quantity) ?? 0,
    stock_level: isFilament ? null : state.stock_level,
    attributes: liveAttributes,
  });
  const nennField = template?.fields.find((f) => f.key === 'nenngewicht_g');
  const weightFields = template?.fields.filter(
    (f) => FILAMENT_WEIGHT_KEYS.includes(f.key) && f.key !== 'nenngewicht_g',
  );

  const priceInput = (label: string, hint: ReactNode) => (
    <FormField label={label} error={errors.price} hint={hint}>
      {(field) => (
        <UnitInput
          {...field}
          unit="€"
          inputMode="decimal"
          autoComplete="off"
          placeholder="optional"
          invalid={Boolean(errors.price)}
          value={state.price}
          onChange={(e) => set('price', e.target.value)}
        />
      )}
    </FormField>
  );

  /** Nach dem Speichern: Foto hochladen bzw. entfernen. Fehler dabei zeigt der Mutation-Toast. */
  async function finishSave(item: Item, next: boolean) {
    setFinishing(true);
    try {
      if (photo) await uploadImage.mutateAsync({ id: item.id, image: photo.blob });
      else if (removePhoto && original?.image_key) await deleteImage.mutateAsync(item.id);
    } catch {
      // Das Teil ist gespeichert; nur das Foto fehlt. Der Toast nennt den Grund.
    } finally {
      setFinishing(false);
    }
    setPhoto(null);
    setRemovePhoto(false);
    afterSave(item, next);
  }

  function afterSave(item: Item, next: boolean) {
    if (next) {
      toast.success(`„${item.name}“ gespeichert. Weiter mit dem nächsten Teil.`);
      // Gleiche Kategorie, gleicher Ort, gleiche Einheit und Bestandsart – nur Name und Werte leeren.
      setState((s) => ({
        ...emptyForm(index, { item_type: s.item_type, category: s.category, location_id: s.location_id }),
        unit: s.unit,
        stock_level: s.stock_level,
        autoStockMode: s.autoStockMode,
      }));
      setErrors({});
      window.scrollTo({ top: 0 });
      // Filament benennt sich selbst; dort geht es bei den Eigenschaften weiter.
      if (item.item_type !== 'filament') nameRef.current?.focus();
      return;
    }
    if (mode === 'edit' && location.key !== 'default') void navigate(-1);
    else void navigate(`/item/${item.id}`, { replace: true });
  }

  function save(next: boolean) {
    setServerError(null);
    const { payload, errors: found } = formToPayload(index, state, original);
    setErrors(found);
    if (hasErrors(found)) {
      setServerError('Bitte prüfe die markierten Felder.');
      return;
    }
    const onError = (err: unknown) => {
      if (err instanceof ApiError) setErrors(mapServerErrors(index, err, state));
      setServerError(errorMessage(err));
    };
    if (mode === 'edit' && original) {
      update.mutate(
        { id: original.id, patch: payload },
        { onSuccess: (item) => void finishSave(item, false), onError },
      );
    } else {
      create.mutate(payload, { onSuccess: (item) => void finishSave(item, next), onError });
    }
  }

  const properties = template && template.fields.some((f) => !FILAMENT_WEIGHT_KEYS.includes(f.key)) && (
    <Section title={`Eigenschaften · ${template.name}`}>
      <CategoryFields
        template={template}
        values={state.fields}
        errors={errors}
        onChange={setField}
        exclude={isFilament ? FILAMENT_WEIGHT_KEYS : []}
        suggestions={suggestions}
      />
    </Section>
  );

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
      <title>{`${title} · ${APP_NAME}`}</title>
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
              onClick={() => setState((s) => changeItemType(index, s, value))}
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
          <FormField label="Name" error={errors.name} hint={nameHint}>
            {(field) => (
              <>
                <input
                  {...field}
                  ref={nameRef}
                  className={cn('input', errors.name && 'input-invalid')}
                  autoFocus={mode === 'create' && !original && !isFilament}
                  autoComplete="off"
                  placeholder={
                    isFilament
                      ? 'Entsteht aus Material, Zusatz und Farbe'
                      : 'z. B. Zylinderkopfschraube M3×10'
                  }
                  value={effectiveName(state)}
                  onChange={(e) => setState((s) => changeName(s, e.target.value))}
                />
                {offerAutoName && (
                  <button
                    type="button"
                    className="chip mt-2 max-w-full px-3"
                    onClick={() => setState(resetAutoName)}
                  >
                    <WandSparkles className="size-4 shrink-0" aria-hidden />
                    <span className="truncate">Automatisch: {builtName}</span>
                  </button>
                )}
              </>
            )}
          </FormField>

          <FormField
            label="Kategorie"
            error={errors.category}
            hint={
              isNewCategory
                ? 'Neue Kategorie – wird beim Speichern angelegt. Felder dafür legst du unter Mehr › Kategorien fest.'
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
                  onChange={(e) => setState((s) => changeCategory(index, s, e.target.value))}
                />
                <SuggestionChips
                  label="Kategorie-Vorschläge"
                  options={categorySuggestions}
                  value={state.category}
                  onPick={(name) => setState((s) => changeCategory(index, s, name))}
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

        <Section title="Foto">
          <div className="flex items-center gap-4">
            <div className="flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-stone-100 dark:bg-stone-800">
              {photoBusy ? (
                <LoaderCircle className="muted size-6 animate-spin" aria-label="Verkleinere Foto …" />
              ) : photoPreview ? (
                <img src={photoPreview} alt="Vorschau" className="size-full object-cover" />
              ) : (
                <span className="muted px-2 text-center text-xs">Kein Foto</span>
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <ImagePicker onPick={(f) => void pickPhoto(f)} disabled={photoBusy} stacked />
              {(photo || existingPhoto) && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm w-full text-red-700 dark:text-red-400"
                  onClick={() => {
                    setPhoto(null);
                    setRemovePhoto(true);
                  }}
                >
                  <Trash className="size-4" aria-hidden />
                  Foto entfernen
                </button>
              )}
            </div>
          </div>
          {photo && (
            <p className="muted text-xs">Wird beim Speichern hochgeladen ({formatKb(photo.blob.size)}).</p>
          )}
        </Section>

        {isFilament && properties}

        {isFilament && (
          <Section title="Kauf">
            <div className="grid items-start gap-4 sm:grid-cols-2">
              {priceInput('Preis der Spule', 'Was die ganze Spule gekostet hat.')}
              {nennField && (
                <FormField
                  label={nennField.label}
                  error={errors['fields.nenngewicht_g']}
                  hint="Filament laut Packung, ohne Spule."
                >
                  {(field) => (
                    <>
                      <UnitInput
                        {...field}
                        unit="g"
                        inputMode="decimal"
                        autoComplete="off"
                        invalid={Boolean(errors['fields.nenngewicht_g'])}
                        value={state.fields.nenngewicht_g ?? ''}
                        onChange={(e) => setField('nenngewicht_g', e.target.value)}
                      />
                      <div
                        className="mt-2 flex flex-wrap gap-2"
                        role="group"
                        aria-label="Übliche Spulengrößen"
                      >
                        {SPOOL_SIZES_G.map((grams) => {
                          const active = parseNumber(state.fields.nenngewicht_g ?? '') === grams;
                          return (
                            <button
                              key={grams}
                              type="button"
                              aria-pressed={active}
                              className={cn('chip px-3', active && 'chip-active')}
                              onClick={() => setField('nenngewicht_g', String(grams))}
                            >
                              {formatNumber(grams)} g
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </FormField>
              )}
            </div>
            {perKg !== null && (
              <p className="rounded-2xl bg-stone-100 p-3 text-sm dark:bg-stone-800">
                <strong className="tabular-nums">{formatPrice(perKg)}</strong> pro kg
                {liveValue !== null && (
                  <>
                    {' '}
                    · Rest der Spule ≈ <strong className="tabular-nums">{formatPrice(liveValue)}</strong>
                  </>
                )}
              </p>
            )}
          </Section>
        )}

        {isFilament ? (
          <Section title="Gewicht">
            <div className="grid items-start gap-4 sm:grid-cols-2">
              {weightFields?.map((f) => (
                <FormField key={f.key} label={f.label} error={errors[`fields.${f.key}`]}>
                  {(field) => (
                    <>
                      <UnitInput
                        {...field}
                        unit="g"
                        inputMode="decimal"
                        autoComplete="off"
                        invalid={Boolean(errors[`fields.${f.key}`])}
                        value={state.fields[f.key] ?? ''}
                        onChange={(e) => setField(f.key, e.target.value)}
                      />
                      {f.key === 'leergewicht_g' && hasManufacturer && (
                        <SpoolSuggestions
                          hersteller={state.fields.hersteller ?? ''}
                          value={state.fields.leergewicht_g ?? ''}
                          onPick={(grams) => setState((s) => pickSpoolWeight(s, grams))}
                        />
                      )}
                    </>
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

        {!isFilament && properties}

        {!isFilament && (
          <Section title="Kosten">
            {priceInput(
              `Preis pro ${state.unit.trim() || 'Stk'}`,
              liveValue !== null ? (
                <>
                  Bestand ≈ <strong className="tabular-nums">{formatPrice(liveValue)}</strong>
                </>
              ) : (
                'Optional. Bei Packungen: Preis ÷ Anzahl, z. B. 12 € für 100 Stk = 0,12.'
              ),
            )}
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
        {!online && <p className="muted mb-2 text-sm">{OFFLINE_HINT}</p>}
        <div className="flex gap-2">
          {mode === 'create' && (
            <button
              type="button"
              className="btn btn-secondary flex-1"
              disabled={pending || !online}
              onClick={() => save(true)}
            >
              Speichern & nächstes
            </button>
          )}
          <button type="submit" className="btn btn-primary flex-1" disabled={pending || !online}>
            {pending ? 'Speichere …' : 'Speichern'}
          </button>
        </div>
      </div>
    </form>
  );
}

/** Leergewicht-Vorschläge zum gewählten Hersteller (Schätzwerte aus `src/shared/spools.ts`). */
function SpoolSuggestions({
  hersteller,
  value,
  onPick,
}: {
  hersteller: string;
  value: string;
  onPick: (grams: number) => void;
}) {
  const name = hersteller.trim();
  if (name === '') {
    return (
      <p className="muted mt-2 text-sm">
        Wähle oben den Hersteller, dann wird das Leergewicht der Spule vorgeschlagen.
      </p>
    );
  }
  const spools = spoolsFor(name);
  if (spools.length === 0) {
    return (
      <p className="muted mt-2 text-sm">
        Für „{name}“ ist kein Leergewicht hinterlegt. Am genauesten: eine leere Spule wiegen.
      </p>
    );
  }
  const current = parseNumber(value);
  return (
    <div className="mt-2 space-y-2">
      <p className="muted text-sm">
        {spools.length > 1 ? 'Welche Spule? ' : ''}Leergewicht laut Liste, geschätzt. Am genauesten: eine
        leere Spule wiegen.
      </p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Leergewicht laut Spulenliste">
        {spools.map((spool) => {
          const active = current === spool.leergewicht_g;
          return (
            <button
              key={`${spool.hersteller}-${spool.spule ?? ''}`}
              type="button"
              aria-pressed={active}
              className={cn('chip px-3 py-1 text-left', active && 'chip-active')}
              onClick={() => onPick(spool.leergewicht_g)}
            >
              {spool.spule ?? spool.hersteller} · {formatNumber(spool.leergewicht_g)} g
            </button>
          );
        })}
      </div>
    </div>
  );
}
