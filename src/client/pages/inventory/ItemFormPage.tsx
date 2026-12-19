// Create, edit or duplicate an item (/item/new, /item/new?duplicate=:id, /item/:id/edit).
// Further parameters when creating: ?type=filament|tool, ?location=:id.

import { Boxes, Cylinder, LoaderCircle, PackageX, WandSparkles, Wrench } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  DEFAULT_UNITS,
  FILAMENT_BUILTIN_KEYS,
  FILAMENT_WEIGHT_KEYS,
  unitSuggestions,
  type CategoryIndex,
} from '../../../shared/inventory/categories';
import { fillPercent, netWeight, numberAttribute } from '../../../shared/inventory/filament';
import { parseNumber } from '../../../shared/inventory/format';
import { imageUrl } from '../../../shared/inventory/images';
import { SPOOL_SIZES_G, pricePerKg, stockValue } from '../../../shared/inventory/price';
import {
  FILAMENT_SPOOL_KEYS,
  UNIQUE_SPOOL_KEYS,
  defaultFilamentId,
} from '../../../shared/inventory/spoolFields';
import { spoolsFor } from '../../../shared/inventory/spools';
import type { Item, ItemType } from '../../../shared/inventory/schemas';
import { ApiError, errorMessage } from '../../api/client';
import {
  useCategories,
  useCreateItem,
  useDeleteImage,
  useItems,
  useUpdateItem,
  useUploadImage,
} from '../../api/inventory/queries';
import { AttributeEditor } from '../../components/inventory/AttributeEditor';
import { CategoryFields } from '../../components/inventory/CategoryFields';
import { EmptyState } from '../../components/EmptyState';
import { FillBar } from '../../components/inventory/FillBar';
import { FormField, SuggestionChips, UnitInput } from '../../components/FormField';
import { ImagePicker } from '../../components/inventory/ImagePicker';
import { LocationPicker } from '../../components/inventory/LocationPicker';
import { PageHeader } from '../../components/PageHeader';
import { StockLevelButtons } from '../../components/inventory/StockLevel';
import { ErrorState } from '../../components/QueryState';
import { cn } from '../../lib/cn';
import { compressItemPhoto } from '../../lib/inventory/photo';
import { inventoryListUrl } from '../../lib/inventory/routes';
import {
  changeCategory,
  changeField,
  changeItemType,
  changeName,
  collectAttributes,
  duplicateToForm,
  effectiveName,
  emptyForm,
  fieldSuggestions,
  formToPatch,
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
} from '../../lib/inventory/itemForm';
import { useLanguage, useT } from '../../i18n';
import { appName } from '../../lib/appConfig';
import { categoryName, categoryValue } from '../../lib/inventory/categoryName';
import { compareText, formatBytes, formatNumber, formatPrice } from '../../lib/format';
import { useOnline } from '../../lib/online';
import { toast } from '../../lib/toast';

type Mode = 'create' | 'edit';

export function ItemFormPage({ mode }: { mode: Mode }) {
  const t = useT();
  const params = useParams();
  const [search] = useSearchParams();
  const { data: items, isPending, isError, error, refetch } = useItems();
  const { index, list: categories } = useCategories();

  const editId = mode === 'edit' ? Number(params.id) : null;
  const duplicateId = mode === 'create' ? Number(search.get('duplicate')) || null : null;
  const sourceId = editId ?? duplicateId;
  const source = sourceId === null ? undefined : items?.find((i) => i.id === sourceId);

  const title =
    mode === 'edit' ? t.itemForm.editTitle : duplicateId ? t.itemForm.duplicateTitle : t.nav.newItem;
  const back = mode === 'edit' && editId ? `/item/${editId}` : inventoryListUrl();

  // Without the categories, fields and default values are missing. If loading them fails (offline without a
  // cache), the form works without them.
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
        <PageHeader title={title} back={inventoryListUrl()} />
        <EmptyState
          icon={PackageX}
          title={t.itemDetail.notFound(String(sourceId))}
          action={
            <Link to={inventoryListUrl()} className="btn btn-secondary">
              {t.itemDetail.toList}
            </Link>
          }
        />
      </>
    );
  }

  let initial: ItemFormState;
  if (source) initial = mode === 'edit' ? itemToForm(index, source) : duplicateToForm(index, source);
  else {
    const locationParam = Number(search.get('location'));
    const typeParam = search.get('type');
    initial = emptyForm(index, {
      item_type: typeParam === 'filament' || typeParam === 'tool' ? typeParam : 'part',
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
      <h2 className="section-title px-0">{title}</h2>
      {children}
    </section>
  );
}

/** Map the server's errors (details[].path) to the form fields. */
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
  const t = useT();
  const language = useLanguage();
  const [state, setState] = useState(initial);
  // The item as the form opened it, the base of `state`: what the person typed is compared with it, never with the
  // list read again meanwhile (focus, another change), or a tag linked, a booking, a weighing or an adjustment made
  // since would look like a change of this form and be sent back over the new value.
  const [base] = useState(original);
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
  // Photo: shrunk when it is chosen and uploaded only after the item has been saved.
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
      const blob = await compressItemPhoto(file);
      setPhoto({ blob, url: URL.createObjectURL(blob) });
      setRemovePhoto(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.files.photoProcessFailed);
    } finally {
      setPhotoBusy(false);
    }
  }

  const existingPhoto = !removePhoto && original?.image_key ? imageUrl(original.image_key) : null;
  const photoPreview = photo?.url ?? existingPhoto;

  const template = templateFor(index, state);
  const isFilament = state.item_type === 'filament';
  const isTool = state.item_type === 'tool';
  const isNewCategory = state.category.trim() !== '' && !index.find(state.category);
  const hasManufacturer = template?.fields.some((f) => f.key === 'hersteller') ?? false;
  // Filament: the name is built from material, variant and colour, as long as nobody changes it by hand.
  const builtName = generatedName(state);
  const offerAutoName = isFilament && !state.autoName && builtName !== '' && builtName !== state.name.trim();
  const nameHint = !isFilament
    ? undefined
    : state.autoName
      ? t.itemForm.nameHintAuto
      : offerAutoName
        ? t.itemForm.nameHintCustom
        : undefined;

  const set = <K extends keyof ItemFormState>(key: K, value: ItemFormState[K]) =>
    setState((s) => ({ ...s, [key]: value }));
  const setField = (key: string, value: string) => setState((s) => changeField(s, key, value));

  // Matching categories: the most used first, then alphabetically.
  const categorySuggestions = useMemo(() => {
    const needle = categoryName(state.category).trim().toLowerCase();
    return entries
      .filter((e) => (e.category ? e.category.item_type === state.item_type : e.types.has(state.item_type)))
      .filter((e) => needle === '' || categoryName(e.name).toLowerCase().includes(needle))
      .sort((a, b) => b.count - a.count || compareText(a.name, b.name))
      .map((e) => categoryName(e.name))
      .slice(0, 14);
  }, [entries, state.item_type, state.category]);

  const suggestions = useMemo(
    () => fieldSuggestions(items ?? [], template, state.item_type),
    [items, template, state.item_type],
  );

  // Filament: the weight left and the fill level, live from the weight fields.
  const { attributes: liveAttributes } = collectAttributes(index, state);
  const leer = numberAttribute(liveAttributes, 'leergewicht_g');
  const brutto = numberAttribute(liveAttributes, 'bruttogewicht_g');
  const nenn = numberAttribute(liveAttributes, 'nenngewicht_g');
  const computedNet =
    isFilament && leer !== undefined && brutto !== undefined ? netWeight(brutto, leer) : undefined;

  // Costs, live: price per kg (filament) and the value of the stock.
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
  const spoolFields = template?.fields.filter((f) => FILAMENT_SPOOL_KEYS.includes(f.key)) ?? [];
  const derivedFilamentId = defaultFilamentId(liveAttributes.material);
  const spoolHints: Record<string, string> = {
    nfc_uid: t.itemForm.nfcUidHint,
    bambu_tray_uuid: t.itemForm.trayUuidHint,
    tray_info_idx: t.itemForm.filamentIdHint(derivedFilamentId),
  };

  const priceInput = (label: string, hint: ReactNode) => (
    <FormField label={label} error={errors.price} hint={hint}>
      {(field) => (
        <UnitInput
          {...field}
          unit="€"
          inputMode="decimal"
          autoComplete="off"
          placeholder={t.categoryForm.optional}
          invalid={Boolean(errors.price)}
          value={state.price}
          onChange={(e) => set('price', e.target.value)}
        />
      )}
    </FormField>
  );

  /** After saving: upload or remove the photo. Errors in doing so are shown by the mutation's toast. */
  async function finishSave(item: Item, next: boolean) {
    setFinishing(true);
    try {
      if (photo) await uploadImage.mutateAsync({ id: item.id, image: photo.blob });
      else if (removePhoto && original?.image_key) await deleteImage.mutateAsync(item.id);
    } catch {
      // The item is saved; only the photo is missing. The toast names the reason.
    } finally {
      setFinishing(false);
    }
    setPhoto(null);
    setRemovePhoto(false);
    afterSave(item, next);
  }

  function afterSave(item: Item, next: boolean) {
    if (next) {
      toast.success(t.itemForm.savedNext(item.name));
      // Same category, same location, same unit and kind of stock – only clear the name and the values.
      setState((s) => ({
        ...emptyForm(index, { item_type: s.item_type, category: s.category, location_id: s.location_id }),
        unit: s.unit,
        stock_level: s.stock_level,
        autoStockMode: s.autoStockMode,
      }));
      setErrors({});
      window.scrollTo({ top: 0 });
      // Filament names itself; there the user carries on with the properties.
      if (item.item_type !== 'filament') nameRef.current?.focus();
      return;
    }
    if (mode === 'edit' && location.key !== 'default') void navigate(-1);
    else void navigate(`/item/${item.id}`, { replace: true });
  }

  function save(next: boolean) {
    setServerError(null);
    /** Shows the errors of the form; `true` when there are some. */
    const refused = (found: FormErrors) => {
      setErrors(found);
      if (hasErrors(found)) setServerError(t.common.checkFields);
      return hasErrors(found);
    };
    const onError = (err: unknown) => {
      if (err instanceof ApiError) setErrors(mapServerErrors(index, err, state));
      setServerError(errorMessage(err));
    };
    if (mode === 'edit' && base) {
      // Spool fields and the gross weight go along only when changed here: the bridge may link a tag, and a booking
      // or a weighing may change the weight, while the form is open.
      const { patch, errors: found } = formToPatch(index, state, base);
      if (refused(found)) return;
      update.mutate({ id: base.id, patch }, { onSuccess: (item) => void finishSave(item, false), onError });
      return;
    }
    const { payload, errors: found } = formToPayload(index, state);
    if (refused(found)) return;
    create.mutate(payload, { onSuccess: (item) => void finishSave(item, next), onError });
  }

  const properties = template && template.fields.some((f) => !FILAMENT_BUILTIN_KEYS.includes(f.key)) && (
    <Section title={t.itemForm.properties(categoryName(template.name))}>
      <CategoryFields
        template={template}
        values={state.fields}
        errors={errors}
        onChange={setField}
        exclude={isFilament ? FILAMENT_BUILTIN_KEYS : []}
        suggestions={suggestions}
      />
    </Section>
  );

  const typeOptions: { value: ItemType; label: string; icon: typeof Boxes }[] = [
    { value: 'part', label: t.categoryForm.typePart, icon: Boxes },
    { value: 'filament', label: t.categoryForm.typeFilament, icon: Cylinder },
    { value: 'tool', label: t.categoryForm.typeTool, icon: Wrench },
  ];

  return (
    <form
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        save(false);
      }}
      noValidate
      className="max-w-3xl"
    >
      <title>{`${title} · ${appName()}`}</title>
      <PageHeader title={title} back={back} />

      <div className="space-y-4 px-3 pb-4 lg:px-6">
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
              onClick={() => setState((s) => changeItemType(index, s, value))}
              className={cn('btn min-h-12', state.item_type === value ? 'seg-item-active' : 'seg-item')}
            >
              <Icon className="size-5" aria-hidden />
              {label}
            </button>
          ))}
        </div>

        <Section title={t.categoryForm.basics}>
          <FormField label={t.categoryForm.name} error={errors.name} hint={nameHint}>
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
                      ? t.itemForm.namePlaceholderFilament
                      : isTool
                        ? t.itemForm.namePlaceholderTool
                        : t.itemForm.namePlaceholder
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
                    <span className="truncate">{t.itemForm.auto(builtName)}</span>
                  </button>
                )}
              </>
            )}
          </FormField>

          <FormField
            label={t.filter.category}
            error={errors.category}
            hint={isNewCategory ? t.itemForm.categoryNewHint : undefined}
          >
            {(field) => (
              <>
                <input
                  {...field}
                  className="input"
                  autoComplete="off"
                  placeholder={isTool ? t.itemForm.categoryPlaceholderTool : t.itemForm.categoryPlaceholder}
                  value={categoryName(state.category)}
                  onChange={(e) => setState((s) => changeCategory(index, s, categoryValue(e.target.value)))}
                />
                <SuggestionChips
                  label={t.itemForm.categorySuggestions}
                  options={categorySuggestions}
                  value={categoryName(state.category)}
                  onPick={(name) => setState((s) => changeCategory(index, s, categoryValue(name)))}
                />
              </>
            )}
          </FormField>

          <FormField label={t.itemForm.location}>
            {(field) => (
              <LocationPicker
                id={field.id}
                value={state.location_id}
                onChange={(id) => set('location_id', id)}
              />
            )}
          </FormField>
        </Section>

        <Section title={t.photo.title}>
          <div className="flex items-center gap-4">
            <div className="flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-stone-100 dark:bg-stone-800">
              {photoBusy ? (
                <LoaderCircle className="muted size-6 animate-spin" aria-label={t.photo.shrinking} />
              ) : photoPreview ? (
                <img src={photoPreview} alt={t.itemForm.preview} className="size-full object-cover" />
              ) : (
                <span className="muted px-2 text-center text-xs">{t.itemForm.noPhoto}</span>
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <ImagePicker onPick={(f) => void pickPhoto(f)} disabled={photoBusy} stacked />
              {(photo || existingPhoto) && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm w-full text-bad"
                  onClick={() => {
                    setPhoto(null);
                    setRemovePhoto(true);
                  }}
                >
                  {t.photo.remove}
                </button>
              )}
            </div>
          </div>
          {photo && <p className="muted text-xs">{t.itemForm.uploadOnSave(formatBytes(photo.blob.size))}</p>}
        </Section>

        {isFilament && properties}

        {isFilament && (
          <Section title={t.itemForm.purchase}>
            <div className="grid items-start gap-4 sm:grid-cols-2">
              {priceInput(t.itemDetail.spoolPrice, t.itemForm.spoolPriceHint)}
              {nennField && (
                <FormField
                  label={nennField.label}
                  error={errors['fields.nenngewicht_g']}
                  hint={t.itemForm.nominalHint}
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
                        aria-label={t.itemForm.spoolSizes}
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
                <strong className="figure">{formatPrice(perKg)}</strong> {t.itemForm.perKg}
                {liveValue !== null && (
                  <>
                    {' '}
                    · {t.itemForm.restValue} <strong className="figure">{formatPrice(liveValue)}</strong>
                  </>
                )}
              </p>
            )}
          </Section>
        )}

        {isFilament ? (
          <Section title={t.itemForm.weight}>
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
                  {t.weigh.net} <strong className="figure">{formatNumber(computedNet)} g</strong>
                  {fillPercent(computedNet, nenn) !== null && (
                    <> · {t.fill.percent(formatNumber(Math.round(fillPercent(computedNet, nenn) ?? 0)))}</>
                  )}
                </p>
                <FillBar quantity={computedNet} attributes={liveAttributes} className="mt-2" />
              </div>
            ) : (
              <FormField label={t.weigh.net} error={errors.quantity} hint={t.itemForm.remainingHint}>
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
              label={t.itemForm.minStock}
              error={errors.min_quantity}
              hint={t.itemForm.minStockFilamentHint}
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
          <Section title={t.itemDetail.stock}>
            {!isTool && (
              <div
                role="radiogroup"
                aria-label={t.itemForm.stockMode}
                className="grid grid-cols-2 gap-0.5 seg p-[3px]"
              >
                {(
                  [
                    ['count', t.itemForm.count],
                    ['estimate', t.itemForm.estimate],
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
                      className={cn('btn btn-sm min-h-12', active ? 'seg-item-active' : 'seg-item')}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}
            {!isTool && state.stock_level !== null ? (
              <div className="space-y-2">
                <StockLevelButtons
                  value={state.stock_level}
                  onChange={(level) => setState((s) => ({ ...s, stock_level: level, autoStockMode: false }))}
                  label={t.itemForm.estimatedStock}
                />
                <p className="muted text-sm">{t.itemForm.estimateHint}</p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-4">
                  <FormField label={t.itemForm.quantity} error={errors.quantity}>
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
                  <FormField label={t.itemForm.minStock} error={errors.min_quantity}>
                    {(field) => (
                      <UnitInput
                        {...field}
                        unit={state.unit}
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder={t.categoryForm.optional}
                        invalid={Boolean(errors.min_quantity)}
                        value={state.min_quantity}
                        onChange={(e) => set('min_quantity', e.target.value)}
                      />
                    )}
                  </FormField>
                </div>
                <FormField label={t.categoryForm.unit} error={errors.unit}>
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
                        label={t.categoryForm.units}
                        options={unitSuggestions(language)}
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

        {isFilament && spoolFields.length > 0 && (
          <Section title={t.itemForm.spoolIds}>
            <p className="muted -mt-2 text-sm">{t.itemForm.spoolIdsHint}</p>
            <div className="grid items-start gap-4 sm:grid-cols-2">
              {spoolFields.map((f) => {
                // The NFC tag and the Bambu ID are shown, not typed: linked at the touch panel, removed on the
                // spool's page. The form never sends them (`formToPatch` sends only what changed).
                const readOnly = (UNIQUE_SPOOL_KEYS as readonly string[]).includes(f.key);
                return (
                  <FormField
                    key={f.key}
                    label={f.label}
                    error={errors[`fields.${f.key}`]}
                    hint={spoolHints[f.key]}
                    className={f.key === 'bambu_tray_uuid' ? 'sm:col-span-2' : undefined}
                  >
                    {(field) =>
                      readOnly ? (
                        <input
                          {...field}
                          className="input bg-sunk font-mono text-ink-2"
                          readOnly
                          placeholder={t.itemForm.notLinked}
                          value={state.fields[f.key] ?? ''}
                        />
                      ) : (
                        <input
                          {...field}
                          className={cn('input font-mono', errors[`fields.${f.key}`] && 'input-invalid')}
                          autoComplete="off"
                          // Filament IDs of own presets are case-sensitive (`P4d64437`).
                          autoCapitalize="off"
                          spellCheck={false}
                          maxLength={100}
                          placeholder={derivedFilamentId ?? undefined}
                          value={state.fields[f.key] ?? ''}
                          onChange={(e) => setField(f.key, e.target.value)}
                        />
                      )
                    }
                  </FormField>
                );
              })}
            </div>
          </Section>
        )}

        {!isFilament && properties}

        {!isFilament && (
          <Section title={t.itemDetail.costs}>
            {priceInput(
              t.itemDetail.perUnit(state.unit.trim() || DEFAULT_UNITS[language]),
              liveValue !== null ? (
                <>
                  {t.itemForm.stockValue} <strong className="figure">{formatPrice(liveValue)}</strong>
                </>
              ) : (
                t.itemForm.priceHint
              ),
            )}
          </Section>
        )}

        <Section title={t.itemForm.extras}>
          <p className="muted -mt-2 text-sm">{t.itemForm.extrasHint}</p>
          <AttributeEditor rows={state.extras} errors={errors} onChange={(rows) => set('extras', rows)} />
        </Section>

        <Section title={t.itemDetail.notes}>
          <textarea
            className="input min-h-24 py-2.5"
            aria-label={t.itemDetail.notes}
            rows={3}
            placeholder={t.itemForm.notesPlaceholder}
            value={state.notes}
            onChange={(e) => set('notes', e.target.value)}
          />
        </Section>
      </div>

      <div className="sticky bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom))] z-10 border-t border-stone-200 bg-stone-100/95 px-3 py-3 backdrop-blur-md lg:bottom-0 lg:px-6 dark:border-stone-800 dark:bg-stone-950/95">
        {serverError && (
          <p role="alert" className="mb-2 text-sm font-medium text-bad">
            {serverError}
          </p>
        )}
        {!online && <p className="muted mb-2 text-sm">{t.common.offlineHint}</p>}
        <div className="flex gap-2">
          {mode === 'create' && (
            <button
              type="button"
              className="btn btn-secondary flex-1"
              disabled={pending || !online}
              onClick={() => save(true)}
            >
              {t.itemForm.saveNext}
            </button>
          )}
          <button type="submit" className="btn btn-primary flex-1" disabled={pending || !online}>
            {pending ? t.common.saving : t.common.save}
          </button>
        </div>
      </div>
    </form>
  );
}

/** Empty-weight suggestions for the chosen manufacturer (estimates from `src/shared/inventory/spools.ts`). */
function SpoolSuggestions({
  hersteller,
  value,
  onPick,
}: {
  hersteller: string;
  value: string;
  onPick: (grams: number) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const name = hersteller.trim();
  if (name === '') {
    return <p className="muted mt-2 text-sm">{t.itemForm.spoolChooseBrand}</p>;
  }
  const spools = spoolsFor(name);
  if (spools.length === 0) {
    return <p className="muted mt-2 text-sm">{t.itemForm.spoolUnknown(name)}</p>;
  }
  const current = parseNumber(value);
  return (
    <div className="mt-2 space-y-2">
      <p className="muted text-sm">
        {spools.length > 1 ? t.itemForm.spoolWhich : ''}
        {t.itemForm.spoolListHint}
      </p>
      <div className="flex flex-wrap gap-2" role="group" aria-label={t.itemForm.spoolListLabel}>
        {spools.map((spool) => {
          const active = current === spool.leergewicht_g;
          return (
            <button
              key={`${spool.hersteller}-${spool.leergewicht_g}`}
              type="button"
              aria-pressed={active}
              className={cn('chip px-3 py-1 text-left', active && 'chip-active')}
              onClick={() => onPick(spool.leergewicht_g)}
            >
              {spool.spule?.[language] ?? spool.hersteller} · {formatNumber(spool.leergewicht_g)} g
            </button>
          );
        })}
      </div>
    </div>
  );
}
