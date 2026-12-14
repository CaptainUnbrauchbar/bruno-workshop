// Print labels (/print-labels?items=1,2&locations=3&format=a4&start=0). QR codes as SVG, sizes in mm,
// printing through window.print() – "Save as PDF" works in the same dialog. Loaded through lazy().

import { Check, MapPin, Package, Plus, Printer, TriangleExclamationPoint, X } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import type { Item, Location } from '../../../shared/inventory/schemas';
import { useCategoryIndex, useInventoryStatus, useItems, useLocations } from '../../api/inventory/queries';
import { BottomSheet } from '../../components/BottomSheet';
import { SectionNav } from '../../components/inventory/SectionNav';
import { PageHeader } from '../../components/PageHeader';
import { summaryChips } from '../../lib/inventory/attributes';
import { cn } from '../../lib/cn';
import {
  LABEL_FORMATS,
  isLocalBase,
  labelFormat,
  labelUrl,
  paginate,
  parseIdList,
  slotPosition,
  slotsPerPage,
  type LabelFormat,
} from '../../lib/inventory/labels';
import { filterItems } from '../../lib/inventory/search';
import { useLanguage, useT } from '../../i18n';
import { appName } from '../../lib/appConfig';

interface LabelData {
  key: string;
  kind: 'item' | 'location';
  id: number;
  title: string;
  details: string;
  url: string;
}

const PX_PER_MM = 96 / 25.4;
const mm = (value: number) => `${value}mm`;

function useQrCodes(urls: string[]): Map<string, string> {
  const [codes, setCodes] = useState(() => new Map<string, string>());
  const key = urls.join('\n');
  useEffect(() => {
    let cancelled = false;
    const missing = urls.filter((u) => !codes.has(u));
    if (missing.length === 0) return;
    void Promise.all(
      missing.map(async (url) => {
        const svg = await QRCode.toString(url, { type: 'svg', errorCorrectionLevel: 'M', margin: 0 });
        return [url, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`] as const;
      }),
    ).then((entries) => {
      if (!cancelled) setCodes((prev) => new Map([...prev, ...entries]));
    });
    return () => {
      cancelled = true;
    };
    // `key` stands for the list of URLs; new codes are only added for missing URLs.
  }, [key]);
  return codes;
}

function Label({ label, format, qr }: { label: LabelData; format: LabelFormat; qr: string | undefined }) {
  const t = useT();
  const language = useLanguage();
  const padding = format.compact ? 1 : 2.5;
  // 24 mm scan reliably; larger only takes space away from the text.
  const qrSize = Math.min(format.height - 2 * padding, format.compact ? Infinity : 24);
  const gap = format.compact ? 1.5 : 2.5;
  // Narrow text column (62 mm): a slightly smaller font, so that long words break less often.
  const narrow = format.width - 2 * padding - qrSize - gap < 34;
  const style: CSSProperties = {
    width: mm(format.width),
    height: mm(format.height),
    padding: mm(padding),
    gap: mm(gap),
    color: '#000',
    background: '#fff',
    hyphens: 'auto',
  };
  return (
    <div lang={language} className="flex items-center overflow-hidden" style={style}>
      <div style={{ width: mm(qrSize), height: mm(qrSize) }} className="shrink-0">
        {qr && <img src={qr} alt="" style={{ width: '100%', height: '100%' }} />}
      </div>
      {format.compact ? (
        <p style={{ fontSize: '9pt', fontWeight: 700, lineHeight: 1.1 }} className="min-w-0 break-all">
          #{label.id}
        </p>
      ) : (
        <div className="flex h-full min-w-0 flex-1 flex-col justify-between">
          <div className="min-w-0">
            <p
              style={{ fontSize: narrow ? '8.5pt' : '9.5pt', fontWeight: 700, lineHeight: 1.15 }}
              className="line-clamp-2 break-words"
            >
              {label.title}
            </p>
            {label.details && (
              <p
                style={{ fontSize: '7pt', lineHeight: 1.2, marginTop: '1mm' }}
                className="line-clamp-2 break-words"
              >
                {label.details}
              </p>
            )}
          </div>
          <p style={{ fontSize: '8pt', fontWeight: 700 }}>
            {label.kind === 'location' ? t.labels.locationNumber(label.id) : `#${label.id}`}
          </p>
        </div>
      )}
    </div>
  );
}

function Page({
  page,
  format,
  codes,
  last,
  outline,
}: {
  page: (LabelData | null)[];
  format: LabelFormat;
  codes: Map<string, string>;
  last: boolean;
  outline?: boolean;
}) {
  return (
    <div
      className="relative overflow-hidden bg-white"
      style={{
        width: mm(format.pageWidth),
        height: mm(format.pageHeight),
        breakAfter: last ? 'auto' : 'page',
      }}
    >
      {page.map((label, index) => {
        const pos = slotPosition(format, index);
        return (
          <div
            key={label?.key ?? `leer-${index}`}
            className={cn('absolute', outline && 'outline outline-1 -outline-offset-1 outline-stone-300')}
            style={{
              top: mm(pos.top),
              left: mm(pos.left),
              width: mm(format.width),
              height: mm(format.height),
            }}
          >
            {label && <Label label={label} format={format} qr={codes.get(label.url)} />}
          </div>
        );
      })}
    </div>
  );
}

/** Screen preview: the page scaled to fit the width (CSS zoom). */
function Preview({ children, format }: { children: ReactNode; format: LabelFormat }) {
  const ref = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(0.5);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setZoom(Math.min(1.5, el.clientWidth / (format.pageWidth * PX_PER_MM)));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [format.pageWidth]);
  return (
    <div ref={ref} className="w-full">
      <div className="w-fit shadow-md ring-1 ring-stone-300 dark:ring-stone-700" style={{ zoom }}>
        {children}
      </div>
    </div>
  );
}

export function LabelsPage() {
  const t = useT();
  const [params, setParams] = useSearchParams();
  const { data: items = [] } = useItems();
  const { data: locations = [] } = useLocations();
  const status = useInventoryStatus();
  const categoryIndex = useCategoryIndex();
  const [picker, setPicker] = useState<'items' | 'locations' | null>(null);

  const format = labelFormat(params.get('format'));
  const start = Math.max(0, Number(params.get('start')) || 0);
  const itemIds = parseIdList(params.get('items'));
  const locationIds = parseIdList(params.get('locations'));
  // New labels carry the address of this app: PUBLIC_BASE_URL if set, else the address it is opened at.
  const base = status.data?.public_base_url ?? window.location.origin;

  const update = (changes: Record<string, string | null>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(changes)) {
          if (value === null || value === '') next.delete(key);
          else next.set(key, value);
        }
        return next;
      },
      { replace: true },
    );
  const setIds = (key: 'items' | 'locations', ids: number[]) => update({ [key]: ids.join(',') || null });

  const labels = useMemo<LabelData[]>(() => {
    const byItem = new Map(items.map((i) => [i.id, i]));
    const byLocation = new Map(locations.map((l) => [l.id, l]));
    const result: LabelData[] = [];
    for (const id of locationIds) {
      const loc = byLocation.get(id);
      if (!loc) continue;
      const parent = loc.path.split(' › ').slice(0, -1).join(' › ');
      result.push({
        key: `l${id}`,
        kind: 'location',
        id,
        title: loc.name,
        details: parent || (loc.notes ?? ''),
        url: labelUrl(base, 'location', id),
      });
    }
    for (const id of itemIds) {
      const item = byItem.get(id);
      if (!item) continue;
      result.push({
        key: `i${id}`,
        kind: 'item',
        id,
        title: item.name,
        details: summaryChips(categoryIndex, item, 3).join(' · '),
        url: labelUrl(base, 'item', id),
      });
    }
    return result;
  }, [items, locations, params, base, categoryIndex]);

  const codes = useQrCodes(labels.map((l) => l.url));
  const pages = paginate(labels, format, start);
  // Not before the base address is known (or cannot be loaded: then the current address is the best guess).
  const ready = !status.isPending && labels.every((l) => codes.has(l.url));
  const perPage = slotsPerPage(format);

  return (
    <div className="mx-auto max-w-5xl">
      <title>{`${t.labels.title} · ${appName()}`}</title>
      {/* Page size and margins for printing, matching the format. */}
      <style>{`@page { size: ${format.pageWidth}mm ${format.pageHeight}mm; margin: 0; }`}</style>

      <div className="print:hidden">
        <PageHeader title={t.labels.title} subtitle={t.labels.summary(labels.length, pages.length)} />
        <SectionNav className="mb-4" />
        <div className="grid gap-5 px-3 pb-8 lg:grid-cols-[minmax(0,22rem)_1fr] lg:px-6">
          <div className="min-w-0 space-y-5">
            <section className="card space-y-3 p-4" aria-labelledby="format-heading">
              <h2
                id="format-heading"
                className="text-sm font-semibold tracking-wide text-stone-500 uppercase dark:text-stone-400"
              >
                {t.labels.format}
              </h2>
              <div role="radiogroup" aria-labelledby="format-heading" className="space-y-2">
                {LABEL_FORMATS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    role="radio"
                    aria-checked={f.id === format.id}
                    onClick={() => update({ format: f.id === 'a4' ? null : f.id, start: null })}
                    className={cn(
                      'flex min-h-14 w-full items-center gap-3 rounded-2xl border-2 px-3 py-2 text-left',
                      f.id === format.id
                        ? 'border-accent-400 bg-accent-50 dark:bg-accent-950/40'
                        : 'border-stone-200 dark:border-stone-700',
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{t.labels.formats[f.id].name}</span>
                      <span className="muted block text-xs">{t.labels.formats[f.id].description}</span>
                    </span>
                    {f.id === format.id && (
                      <Check className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
                    )}
                  </button>
                ))}
              </div>
            </section>

            {perPage > 1 && (
              <section className="card space-y-3 p-4" aria-labelledby="start-heading">
                <h2
                  id="start-heading"
                  className="text-sm font-semibold tracking-wide text-stone-500 uppercase dark:text-stone-400"
                >
                  {t.labels.firstFree}
                </h2>
                <p className="muted text-sm">{t.labels.firstFreeHint}</p>
                <div
                  className="mx-auto grid w-40 gap-1"
                  style={{ gridTemplateColumns: `repeat(${format.columns}, minmax(0, 1fr))` }}
                  role="radiogroup"
                  aria-labelledby="start-heading"
                >
                  {Array.from({ length: perPage }, (_, i) => (
                    <button
                      key={i}
                      type="button"
                      role="radio"
                      aria-checked={i === Math.min(start, perPage - 1)}
                      aria-label={t.labels.slot(Math.floor(i / format.columns) + 1, (i % format.columns) + 1)}
                      onClick={() => update({ start: i === 0 ? null : String(i) })}
                      className={cn(
                        'h-6 rounded border',
                        i < start
                          ? 'border-stone-200 bg-stone-200 dark:border-stone-700 dark:bg-stone-700'
                          : 'border-stone-300 dark:border-stone-600',
                        i === Math.min(start, perPage - 1) && 'border-accent-500 bg-accent-400',
                      )}
                    />
                  ))}
                </div>
              </section>
            )}

            <section className="card space-y-3 p-4" aria-labelledby="selection-heading">
              <h2
                id="selection-heading"
                className="text-sm font-semibold tracking-wide text-stone-500 uppercase dark:text-stone-400"
              >
                {t.labels.selection}
              </h2>
              {labels.length === 0 ? (
                <p className="muted text-sm">{t.labels.nothingSelected}</p>
              ) : (
                <ul className="space-y-1">
                  {labels.map((label) => (
                    <li key={label.key} className="flex min-h-12 items-center gap-2">
                      {label.kind === 'item' ? (
                        <Package className="muted size-4 shrink-0" aria-hidden />
                      ) : (
                        <MapPin className="muted size-4 shrink-0" aria-hidden />
                      )}
                      <span className="min-w-0 flex-1 truncate text-sm">
                        <span className="muted tabular-nums">#{label.id}</span> {label.title}
                      </span>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        aria-label={t.labels.remove(label.title)}
                        onClick={() =>
                          label.kind === 'item'
                            ? setIds(
                                'items',
                                itemIds.filter((i) => i !== label.id),
                              )
                            : setIds(
                                'locations',
                                locationIds.filter((i) => i !== label.id),
                              )
                        }
                      >
                        <X className="size-5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className="btn btn-secondary" onClick={() => setPicker('items')}>
                  <Plus className="size-5" aria-hidden />
                  {t.labels.items}
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setPicker('locations')}>
                  <Plus className="size-5" aria-hidden />
                  {t.labels.locations}
                </button>
              </div>
            </section>
          </div>

          {/* min-w-0: the preview is as wide as its zoom makes it; without it a narrow phone scrolls sideways. */}
          <div className="min-w-0 space-y-4">
            {isLocalBase(base) && (
              <p
                role="alert"
                className="flex gap-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/50 dark:text-amber-200"
              >
                <TriangleExclamationPoint className="size-5 shrink-0" aria-hidden />
                <span>
                  {t.labels.localWarning[0]}
                  <strong>{base}</strong>
                  {t.labels.localWarning[1]}
                  <code>PUBLIC_BASE_URL</code>
                  {t.labels.localWarning[2]}
                </span>
              </p>
            )}
            <button
              type="button"
              className="btn btn-primary w-full"
              disabled={labels.length === 0 || !ready}
              onClick={() => window.print()}
            >
              <Printer className="size-5" aria-hidden />
              {t.labels.print}
            </button>
            <p className="muted text-xs">{t.labels.printHint}</p>
            {pages.slice(0, 2).map((page, i) => (
              <Preview key={i} format={format}>
                <Page page={page} format={format} codes={codes} last outline />
              </Preview>
            ))}
            {pages.length > 2 && <p className="muted text-sm">{t.labels.morePages(pages.length - 2)}</p>}
          </div>
        </div>
      </div>

      {/* Only in print: the pages at their actual size. */}
      <div className="hidden print:block">
        {pages.map((page, i) => (
          <Page key={i} page={page} format={format} codes={codes} last={i === pages.length - 1} />
        ))}
      </div>

      <ItemPickerSheet
        open={picker === 'items'}
        onClose={() => setPicker(null)}
        items={items}
        selected={itemIds}
        onChange={(ids) => setIds('items', ids)}
      />
      <LocationPickerSheet
        open={picker === 'locations'}
        onClose={() => setPicker(null)}
        locations={locations}
        items={items}
        selected={locationIds}
        onChange={(ids) => setIds('locations', ids)}
        onAddItems={(ids) => setIds('items', [...new Set([...itemIds, ...ids])])}
      />
    </div>
  );
}

function CheckRow({
  checked,
  onToggle,
  children,
}: {
  checked: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <li>
      <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-2 hover:bg-stone-100 dark:hover:bg-stone-800">
        <input
          type="checkbox"
          className="size-5 shrink-0 accent-accent-500"
          checked={checked}
          onChange={onToggle}
        />
        <span className="min-w-0 flex-1">{children}</span>
      </label>
    </li>
  );
}

function toggle(ids: number[], id: number): number[] {
  return ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id];
}

function ItemPickerSheet(props: {
  open: boolean;
  onClose: () => void;
  items: Item[];
  selected: number[];
  onChange: (ids: number[]) => void;
}) {
  const t = useT();
  const [q, setQ] = useState('');
  const matches = useMemo(
    () => filterItems(props.items, { q, filter: 'all', category: null, sort: 'name' }),
    [props.items, q],
  );
  const allSelected = matches.length > 0 && matches.every((i) => props.selected.includes(i.id));
  return (
    <BottomSheet
      open={props.open}
      onClose={props.onClose}
      title={t.labels.pickItems}
      footer={
        <button type="button" className="btn btn-primary w-full" onClick={props.onClose}>
          {t.labels.done(props.selected.length)}
        </button>
      }
    >
      <div className="sticky top-0 z-10 -mx-5 space-y-2 bg-white px-5 pb-3 dark:bg-stone-900">
        <input
          type="search"
          className="input"
          placeholder={t.labels.searchPlaceholder}
          aria-label={t.labels.searchLabel}
          data-autofocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button
          type="button"
          className="btn btn-ghost btn-sm w-full"
          onClick={() =>
            props.onChange(
              allSelected
                ? props.selected.filter((id) => !matches.some((m) => m.id === id))
                : [...new Set([...props.selected, ...matches.map((m) => m.id)])],
            )
          }
        >
          {allSelected ? t.labels.deselectMatches : t.labels.selectMatches(matches.length)}
        </button>
      </div>
      <ul className="-mx-2">
        {matches.map((item) => (
          <CheckRow
            key={item.id}
            checked={props.selected.includes(item.id)}
            onToggle={() => props.onChange(toggle(props.selected, item.id))}
          >
            <span className="block truncate font-medium">{item.name}</span>
            <span className="muted block truncate text-xs">
              #{item.id} · {item.location_path ?? t.item.noLocation}
            </span>
          </CheckRow>
        ))}
      </ul>
    </BottomSheet>
  );
}

function LocationPickerSheet(props: {
  open: boolean;
  onClose: () => void;
  locations: Location[];
  items: Item[];
  selected: number[];
  onChange: (ids: number[]) => void;
  onAddItems: (ids: number[]) => void;
}) {
  const t = useT();
  return (
    <BottomSheet
      open={props.open}
      onClose={props.onClose}
      title={t.labels.pickLocations}
      footer={
        <button type="button" className="btn btn-primary w-full" onClick={props.onClose}>
          {t.labels.done(props.selected.length)}
        </button>
      }
    >
      <ul className="-mx-2">
        {props.locations.map((loc) => {
          const here = props.items.filter((i) => i.location_id === loc.id).map((i) => i.id);
          return (
            <CheckRow
              key={loc.id}
              checked={props.selected.includes(loc.id)}
              onToggle={() => props.onChange(toggle(props.selected, loc.id))}
            >
              <span className="flex items-center gap-2">
                <span className="min-w-0 flex-1" style={{ paddingLeft: `${loc.depth * 0.75}rem` }}>
                  <span className="block truncate font-medium">{loc.name}</span>
                  <span className="muted block text-xs">{t.labels.locationNumber(loc.id)}</span>
                </span>
                {here.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm shrink-0"
                    onClick={(e) => {
                      e.preventDefault();
                      props.onAddItems(here);
                    }}
                  >
                    + {t.locations.itemCount(here.length)}
                  </button>
                )}
              </span>
            </CheckRow>
          );
        })}
      </ul>
    </BottomSheet>
  );
}
