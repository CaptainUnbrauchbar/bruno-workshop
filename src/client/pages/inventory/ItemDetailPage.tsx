// Detail of an item. Mobile: full screen. Desktop: right-hand column next to the list.
// People who may only read the inventory see every field, but no actions: no photo change, no quick actions, no
// link to the location page, no edit, duplicate, label or delete.

import { Camera, Check, Copy, MapPin, PackageX, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { numberAttribute } from '../../../shared/inventory/filament';
import { pricePerKg, stockValue } from '../../../shared/inventory/price';
import type { Item } from '../../../shared/inventory/schemas';
import { BAMBU_TRAY_UUID_KEY, NFC_UID_KEY, type UniqueSpoolKey } from '../../../shared/inventory/spoolFields';
import {
  useCategoryIndex,
  useDeleteItem,
  useItem,
  useLocationIndex,
  useRemoveSpoolId,
} from '../../api/inventory/queries';
import { ApiError } from '../../api/client';
import { ColorSwatch } from '../../components/inventory/ColorSwatch';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState } from '../../components/EmptyState';
import { ItemThumb } from '../../components/inventory/ItemThumb';
import { BackButton } from '../../components/PageHeader';
import { PhotoSheet } from '../../components/inventory/PhotoSheet';
import { QuantityControls } from '../../components/inventory/QuantityControls';
import { SlotBadge } from '../../components/inventory/SlotBadge';
import { SpoolUsageSection } from '../../components/inventory/SpoolUsage';
import { StockLevelGauge } from '../../components/inventory/StockLevel';
import { ErrorState } from '../../components/QueryState';
import { attributeRows, isValidHex, spoolRows, type SpoolRow } from '../../lib/inventory/attributes';
import { itemPlace, type ItemPlace } from '../../lib/inventory/locations';
import { INVENTORY_PATHS } from '../../lib/inventory/routes';
import { useInventoryAccess } from '../../lib/inventory/useInventoryAccess';
import { itemSlot, slotBadgeText, slotDetailText } from '../../lib/inventory/slotBadges';
import { useSpoolSlots } from '../../lib/inventory/useSpoolSlots';
import { Printer3D } from '../../components/icons';
import { useT, type Messages } from '../../i18n';
import { appName } from '../../lib/appConfig';
import { categoryName } from '../../lib/inventory/categoryName';
import { formatDateTime, formatNumber, formatPrice, formatQuantity, formatRelative } from '../../lib/format';
import { useOnline } from '../../lib/online';
import { toast } from '../../lib/toast';

/** Rows for "Costs": the price, for filament the price per kg, and the value of the stock. */
function costRows(t: Messages, item: Item): { label: string; value: string }[] {
  if (item.price === null) return [];
  const value = stockValue(item);
  if (item.item_type === 'filament') {
    const nenn = numberAttribute(item.attributes, 'nenngewicht_g');
    const perKg = pricePerKg(item.price, nenn);
    return [
      {
        label: t.itemDetail.spoolPrice,
        value:
          nenn !== undefined
            ? t.itemDetail.priceFor(formatPrice(item.price), formatNumber(nenn))
            : formatPrice(item.price),
      },
      ...(perKg !== null ? [{ label: t.itemDetail.perKg, value: formatPrice(perKg) }] : []),
      ...(value !== null ? [{ label: t.itemDetail.remainingValue, value: `≈ ${formatPrice(value)}` }] : []),
    ];
  }
  return [
    { label: t.itemDetail.perUnit(item.unit), value: formatPrice(item.price) },
    ...(value !== null ? [{ label: t.itemDetail.stockValue, value: formatPrice(value) }] : []),
  ];
}

/** The full path of the item's location and below it the lowest location's note (the compartment, e.g. `A1`). */
function PlaceLines({ place }: { place: ItemPlace }) {
  return (
    <>
      <span className="flex items-center gap-1">
        <MapPin className="size-4 shrink-0" aria-hidden />
        <span className="truncate">{place.path}</span>
      </span>
      {place.notes !== null && <span className="pl-5 break-words whitespace-pre-line">{place.notes}</span>}
    </>
  );
}

/** A spool ID: small, monospace, selectable, with a copy button. */
function SpoolIdRow({ row }: { row: SpoolRow }) {
  const t = useT();
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(row.value);
      setCopied(true);
      toast.success(t.itemDetail.copied);
    } catch {
      toast.error(t.itemDetail.copyFailed);
    }
  }

  return (
    <div className="flex min-h-11 items-center justify-between gap-4 px-4 py-1">
      <dt className="muted shrink-0 text-sm">{row.label}</dt>
      <dd className="flex min-w-0 items-center gap-1 text-right">
        <span className="min-w-0">
          <code className="font-mono text-xs break-all select-all">{row.value}</code>
          {row.derived && <span className="muted block text-xs">{t.itemDetail.fromMaterial}</span>}
        </span>
        <button
          type="button"
          className="btn btn-ghost btn-icon shrink-0"
          onClick={() => void copy()}
          aria-label={t.itemDetail.copy(row.label)}
        >
          {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
        </button>
      </dd>
    </div>
  );
}

export function ItemDetailPage() {
  const t = useT();
  const params = useParams();
  const id = Number(params.id);
  const { data: item, isPending, isError, error, refetch } = useItem(id);
  const location = useLocation();
  const navigate = useNavigate();
  const remove = useDeleteItem();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  // The tag or Bambu ID to remove, with the value shown when the dialog opened (the precondition of the request).
  const [removing, setRemoving] = useState<{ key: UniqueSpoolKey; value: string } | null>(null);
  const removeSpoolId = useRemoveSpoolId();
  const online = useOnline();
  const categoryIndex = useCategoryIndex();
  const { canEdit } = useInventoryAccess();
  // The location's note (the compartment) comes from the list of locations, which only admins get.
  const { byId: locationsById } = useLocationIndex(canEdit);
  // The AMS slot from the bridge (admins with a bridge on this device); the page never waits for it.
  const spoolSlots = useSpoolSlots();
  const listUrl = `${INVENTORY_PATHS.list}${location.search}`;

  const header = (title?: ReactNode) => (
    <header className="sticky top-0 z-10 flex min-h-14 items-center gap-1 bg-stone-100/90 px-2 backdrop-blur-md lg:bg-white/90 dark:bg-stone-950/90 dark:lg:bg-stone-900/90">
      <BackButton fallback={listUrl} className="lg:hidden" />
      <p className="muted min-w-0 flex-1 truncate pl-1 text-sm">{title}</p>
      <Link
        to={listUrl}
        className="btn btn-ghost btn-icon hidden lg:inline-flex"
        aria-label={t.itemDetail.close}
      >
        <X className="size-5" />
      </Link>
    </header>
  );

  if (isPending) return header(t.common.loading);
  if (isError)
    return (
      <>
        {header()}
        <ErrorState error={error} onRetry={() => void refetch()} />
      </>
    );
  if (!item) {
    return (
      <>
        {header()}
        <EmptyState
          icon={PackageX}
          title={t.itemDetail.notFound(params.id ?? '')}
          action={
            <Link to={listUrl} className="btn btn-secondary">
              {t.itemDetail.toList}
            </Link>
          }
        >
          {t.itemDetail.maybeDeleted}
        </EmptyState>
      </>
    );
  }

  const rows = attributeRows(categoryIndex, item);
  const spool = spoolRows(categoryIndex, item);
  // Tags change only here (removed) and at the touch panel (linked): the actions for what the spool holds.
  const removable = canEdit
    ? spool.filter(
        (row): row is SpoolRow & { key: UniqueSpoolKey } =>
          row.key === NFC_UID_KEY || row.key === BAMBU_TRAY_UUID_KEY,
      )
    : [];
  const costs = costRows(t, item);
  const slot = itemSlot(item, spoolSlots.bySpool);
  const place = itemPlace(item, locationsById);
  // With a bridge set up, a spool's slot line holds its place from the start: the answer fills it, nothing below
  // moves under the finger (a page opened by a QR scan). Without one, no line at all.
  const slotLine = item.item_type === 'filament' && spoolSlots.configured;

  return (
    <article className="pb-8">
      <title>{`${item.name} · ${appName()}`}</title>
      {header(
        <>
          <span className="code-text">{item.code}</span> · {categoryName(item.category)}
        </>,
      )}

      <div className="space-y-5 px-4 pt-2 lg:px-6">
        <div className="flex gap-4">
          {canEdit ? (
            <button
              type="button"
              className="relative shrink-0 self-start rounded-xl"
              onClick={() => setPhotoOpen(true)}
              aria-label={item.image_key ? t.itemDetail.photoChange : t.itemDetail.photoAdd}
            >
              <ItemThumb item={item} className="size-20 sm:size-24" />
              {!item.image_key && (
                <span className="absolute -right-1.5 -bottom-1.5 flex size-8 items-center justify-center bg-accent text-white ring-2 ring-ground">
                  <Camera className="size-4" aria-hidden />
                </span>
              )}
            </button>
          ) : (
            <ItemThumb item={item} className="size-20 self-start sm:size-24" />
          )}
          <div className="min-w-0 flex-1">
            <h1 className="text-xl leading-tight font-bold break-words hyphens-auto sm:text-2xl">
              {item.name}
            </h1>
            {place && !canEdit ? (
              <p className="muted flex min-h-12 flex-col justify-center text-sm">
                <PlaceLines place={place} />
              </p>
            ) : place && item.location_id !== null ? (
              <Link
                to={`/location/${item.location_id}`}
                className="muted -ml-1 flex min-h-12 flex-col justify-center rounded-lg px-1 text-sm hover:underline"
              >
                <PlaceLines place={place} />
              </Link>
            ) : (
              <p className="muted flex min-h-12 items-center gap-1 text-sm">
                <MapPin className="size-4 shrink-0" aria-hidden />
                {t.item.noLocation}
              </p>
            )}
            {slotLine && (
              <p className="mb-2 flex h-6 min-w-0 items-center gap-2 text-sm">
                {slot ? (
                  <>
                    <SlotBadge {...slotBadgeText(slot, t)} />
                    <span className="muted truncate" title={slotDetailText(slot, t, formatRelative)}>
                      {slotDetailText(slot, t, formatRelative)}
                    </span>
                  </>
                ) : (
                  spoolSlots.known && (
                    <span className="muted inline-flex items-center gap-1.5">
                      <Printer3D className="size-4 shrink-0" aria-hidden />
                      {t.itemDetail.notInPrinter}
                    </span>
                  )
                )}
              </p>
            )}
          </div>
        </div>

        <section className="card space-y-3 p-4" aria-label={t.itemDetail.stock}>
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="muted text-sm">
                {item.item_type === 'filament'
                  ? t.weigh.net
                  : item.stock_level
                    ? t.itemDetail.stockEstimated
                    : t.itemDetail.stock}
              </p>
              {item.stock_level !== null ? (
                <div className="mt-1">
                  <StockLevelGauge level={item.stock_level} size="lg" />
                </div>
              ) : (
                <p className="figure text-4xl font-bold">
                  {formatNumber(item.quantity)} <span className="text-xl font-semibold">{item.unit}</span>
                </p>
              )}
            </div>
            <div className="text-right text-sm">
              {item.is_low && <span className="badge-low mb-1">{t.item.lowBadge}</span>}
              {item.stock_level === null && item.min_quantity !== null && (
                <p className="muted">
                  {t.itemDetail.min(formatQuantity({ quantity: item.min_quantity, unit: item.unit }))}
                </p>
              )}
            </div>
          </div>
          {canEdit && <QuantityControls item={item} large />}
        </section>

        {rows.length > 0 && (
          <section aria-labelledby="attr-heading">
            <h2 id="attr-heading" className="section-title mb-2 px-0">
              {t.item.properties}
            </h2>
            <dl className="card divide-y divide-stone-200 dark:divide-stone-800">
              {rows.map((row) => (
                <div key={row.key} className="flex min-h-11 items-center justify-between gap-4 px-4 py-2">
                  <dt className="muted text-sm">{row.label}</dt>
                  <dd className="flex items-center gap-2 text-right font-medium">
                    {row.key === 'farbe_hex' && typeof row.raw === 'string' && isValidHex(row.raw) && (
                      <ColorSwatch color={row.raw} className="size-5" />
                    )}
                    <span className={row.key === 'farbe_hex' ? 'font-mono' : undefined}>{row.value}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        {spool.length > 0 && (
          <section aria-labelledby="spool-heading">
            <h2 id="spool-heading" className="section-title mb-2 px-0">
              {t.itemDetail.spoolIds}
            </h2>
            <dl className="card divide-y divide-stone-200 dark:divide-stone-800">
              {spool.map((row) => (
                <SpoolIdRow key={row.key} row={row} />
              ))}
            </dl>
            {removable.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {removable.map((row) => (
                  <button
                    key={row.key}
                    type="button"
                    className="btn btn-secondary text-bad"
                    onClick={() => setRemoving({ key: row.key, value: row.value })}
                    disabled={!online}
                    title={online ? undefined : t.common.offlineHint}
                  >
                    {row.key === NFC_UID_KEY ? t.itemDetail.removeNfcTag : t.itemDetail.removeTrayUuid}
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* What prints took from the spool: the bridge's bookings, for admins. */}
        {canEdit && item.item_type === 'filament' && <SpoolUsageSection spoolId={item.id} />}

        {costs.length > 0 && (
          <section aria-labelledby="cost-heading">
            <h2 id="cost-heading" className="section-title mb-2 px-0">
              {t.itemDetail.costs}
            </h2>
            <dl className="card divide-y divide-stone-200 dark:divide-stone-800">
              {costs.map((row) => (
                <div key={row.label} className="flex min-h-11 items-center justify-between gap-4 px-4 py-2">
                  <dt className="muted text-sm">{row.label}</dt>
                  <dd className="figure text-right font-medium">{row.value}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        {item.notes && (
          <section aria-labelledby="notes-heading">
            <h2 id="notes-heading" className="section-title mb-2 px-0">
              {t.itemDetail.notes}
            </h2>
            <p className="card p-4 whitespace-pre-wrap">{item.notes}</p>
          </section>
        )}

        {canEdit && (
          <div className="grid grid-cols-2 gap-2">
            <Link to={`/item/${item.id}/edit`} className="btn btn-secondary">
              {t.common.edit}
            </Link>
            <Link to={`/item/new?duplicate=${item.id}`} className="btn btn-secondary">
              {t.itemDetail.duplicate}
            </Link>
            <Link to={`/print-labels?items=${item.id}`} className="btn btn-secondary">
              {t.common.label}
            </Link>
            <button
              type="button"
              className="btn btn-secondary text-bad"
              onClick={() => setConfirmDelete(true)}
              disabled={!online}
              title={online ? undefined : t.common.offlineHint}
            >
              {t.common.delete}
            </button>
          </div>
        )}

        <p className="muted text-xs">
          {t.itemDetail.meta(
            item.code,
            categoryName(item.category),
            formatDateTime(item.created_at),
            formatDateTime(item.updated_at),
          )}
        </p>
      </div>

      {canEdit && <PhotoSheet item={item} open={photoOpen} onClose={() => setPhotoOpen(false)} />}
      {canEdit && (
        <ConfirmDialog
          open={removing !== null}
          title={
            removing?.key === BAMBU_TRAY_UUID_KEY
              ? t.itemDetail.removeTrayUuidTitle
              : t.itemDetail.removeNfcTagTitle
          }
          message={
            removing?.key === BAMBU_TRAY_UUID_KEY
              ? t.itemDetail.removeTrayUuidMessage(removing.value)
              : t.itemDetail.removeNfcTagMessage(removing?.value ?? '')
          }
          confirmLabel={t.itemDetail.remove}
          pending={removeSpoolId.isPending}
          onClose={() => setRemoving(null)}
          onConfirm={() => {
            if (!removing) return;
            const { key, value } = removing;
            removeSpoolId.mutate(
              { id: item.id, key, current: value },
              {
                onSuccess: () => {
                  setRemoving(null);
                  toast.success(
                    key === NFC_UID_KEY ? t.itemDetail.nfcTagRemoved : t.itemDetail.trayUuidRemoved,
                  );
                },
                onError: (error) => {
                  setRemoving(null);
                  toast.error(
                    error instanceof ApiError && error.code === 'precondition_failed'
                      ? t.itemDetail.spoolIdChanged
                      : error.message,
                  );
                },
              },
            );
          }}
        />
      )}
      <ConfirmDialog
        open={confirmDelete}
        title={t.itemDetail.deleteTitle}
        message={t.itemDetail.deleteMessage(item.name, item.code)}
        confirmLabel={t.common.delete}
        pending={remove.isPending}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() =>
          remove.mutate(item.id, {
            onSuccess: () => {
              setConfirmDelete(false);
              toast.success(t.common.deleted(item.name));
              void navigate(listUrl, { replace: true });
            },
          })
        }
      />
    </article>
  );
}
