// Print labels (/print-labels?items=1,2&locations=3&format=a4&start=0). QR codes as SVG, sizes in mm,
// printing through window.print() – "Save as PDF" works in the same dialog. Loaded through lazy().

import { Check, MapPin, Package, TriangleExclamationPoint, X } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import type { Item, Location } from '../../../shared/inventory/schemas';
import { useCategoryIndex, useInventoryStatus, useItems, useLocations } from '../../api/inventory/queries';
import { BottomSheet } from '../../components/BottomSheet';
import { InventoryHeader } from '../../components/inventory/SectionNav';
import { cn } from '../../lib/cn';
import {
  LABEL_FORMATS,
  isLocalBase,
  labelFormat,
  qrContent,
  paginate,
  parseIdList,
  DEFAULT_EDGE_OFFSET,
  MAX_EDGE_OFFSET,
  clampEdgeOffset,
  calibrate,
  calibrationBounds,
  calibrationOverflow,
  clampCalibrationValue,
  contentInsets,
  defaultCalibration,
  isCalibratable,
  normalizeCalibration,
  placeContent,
  type CalibrationKey,
  type LabelCalibration,
  slotPosition,
  slotsPerPage,
  type ContentPlacement,
  type LabelFormat,
} from '../../lib/inventory/labels';
import {
  fitFontSize,
  fitLineSize,
  itemLabelContent,
  locationLabelContent,
  type LabelContent,
} from '../../lib/inventory/labelContent';
import { filterItems } from '../../lib/inventory/search';
import { useLanguage, useT } from '../../i18n';
import { appName } from '../../lib/appConfig';
import { parseNumber, toInputString } from '../../../shared/inventory/format';

interface LabelData {
  key: string;
  kind: 'item' | 'location';
  id: number;
  /** The number printed on the label (`T042`, `F007`, `O013`): no “#”, the letter says what it is. */
  code: string;
  /** Content of the QR code (`qrContent`): the link, or the short code on small formats. */
  qr: string;
  content: LabelContent;
}

const EDGE_OFFSET_KEY = 'labelEdgeOffset';
const CENTERED_KEY = 'labelCenterInCell';
const FORMAT_KEY = 'labelFormat';

/** The setting “printer margin”: a property of the printer, so it is kept on this device, not in the address. */
function useEdgeOffset(): [number, (value: number) => void] {
  const [value, setValue] = useState(() => {
    try {
      const stored = localStorage.getItem(EDGE_OFFSET_KEY);
      return stored === null ? DEFAULT_EDGE_OFFSET : clampEdgeOffset(Number(stored));
    } catch {
      return DEFAULT_EDGE_OFFSET;
    }
  });
  const set = (next: number) => {
    setValue(next);
    try {
      localStorage.setItem(EDGE_OFFSET_KEY, String(next));
    } catch {
      // Private mode: the value only lasts until the page is closed.
    }
  };
  return [value, set];
}

/**
 * The format last chosen on this device. The links to this page (from an item or a location) carry no format, and
 * the sheets of a workshop are always the same, so the choice is kept – otherwise a sheet of another pitch would
 * be printed every time.
 */
function useStoredFormat(): [string | null, (id: string) => void] {
  const [value, setValue] = useState<string | null>(() => {
    try {
      return localStorage.getItem(FORMAT_KEY);
    } catch {
      return null;
    }
  });
  const set = (id: string) => {
    setValue(id);
    try {
      localStorage.setItem(FORMAT_KEY, id);
    } catch {
      // Private mode: the choice only lasts until the page is closed.
    }
  };
  return [value, set];
}

const calibrationKey = (id: string) => `labelCalibration:${id}`;

/**
 * The calibration of a sheet format on this device (`localStorage`, one entry per format id), so that each sheet
 * type keeps its own measurements. Without an entry: the format's defaults.
 */
function useCalibration(format: LabelFormat): [LabelCalibration, (value: LabelCalibration | null) => void] {
  const [version, setVersion] = useState(0);
  const value = useMemo(() => {
    try {
      const stored = localStorage.getItem(calibrationKey(format.id));
      return normalizeCalibration(format, stored === null ? null : JSON.parse(stored));
    } catch {
      return defaultCalibration(format);
    }
    // `version` re-reads the stored entry after a change.
  }, [format, version]);
  const set = (next: LabelCalibration | null) => {
    try {
      if (next === null) localStorage.removeItem(calibrationKey(format.id));
      else localStorage.setItem(calibrationKey(format.id), JSON.stringify(next));
    } catch {
      // Private mode: nothing is kept.
    }
    setVersion((v) => v + 1);
  };
  return [value, set];
}

/** A length in mm: applies a valid value at once; shows the stored value again on leaving the field. */
function MmInput({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const id = useId();
  const [text, setText] = useState(() => toInputString(value, language));
  // A value set from outside (reset, other format) replaces the text unless it already says the same.
  useEffect(() => {
    if (parseNumber(text) !== value) setText(toInputString(value, language));
    // Only the value from outside counts here, not every keystroke.
  }, [value]);
  const parsed = parseNumber(text);
  const valid = parsed !== null && parsed >= min && parsed <= max;
  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          className={cn('input min-w-0 flex-1 tabular-nums', !valid && 'input-invalid')}
          inputMode="decimal"
          value={text}
          onChange={(e) => {
            const next = e.target.value.replace(/[^\d.,]/g, '');
            setText(next);
            const n = parseNumber(next);
            if (n !== null && n >= min && n <= max) onChange(n);
          }}
          onBlur={() => setText(toInputString(value, language))}
        />
        <span className="muted text-sm">mm</span>
      </div>
      {!valid && <p className="text-xs text-bad">{t.labels.calibration.range(min, max)}</p>}
    </div>
  );
}

const CALIBRATION_KEYS: readonly CalibrationKey[] = [
  'marginTop',
  'marginLeft',
  'pitchX',
  'pitchY',
  'padding',
  'paddingLeft',
];

/** Where the grid and the content sit on the sheet, as measured at a real sheet. */
function CalibrationFields({
  format,
  calibrated,
  value,
  onChange,
}: {
  /** The format with its defaults (for the bounds and the reset). */
  format: LabelFormat;
  calibrated: LabelFormat;
  value: LabelCalibration;
  onChange: (value: LabelCalibration | null) => void;
}) {
  const t = useT();
  const id = useId();
  const defaults = defaultCalibration(format);
  const changed = CALIBRATION_KEYS.some((key) => value[key] !== defaults[key]);
  const overflow = calibrationOverflow(calibrated);
  const keys = CALIBRATION_KEYS.filter((key) => key !== 'pitchX' || format.columns > 1);
  return (
    <section className="card space-y-3 p-4" aria-labelledby={`${id}-heading`}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={`${id}-heading`} className="section-title px-0">
          {t.labels.calibration.title}
        </h2>
        {changed && (
          <button
            type="button"
            className="text-sm font-medium text-accent-ink"
            onClick={() => onChange(null)}
          >
            {t.labels.calibration.reset}
          </button>
        )}
      </div>
      <p className="muted text-sm">{t.labels.calibration.hint}</p>
      <div className="grid grid-cols-2 gap-3">
        {keys.map((key) => {
          const { min, max } = calibrationBounds(format, key);
          return (
            <MmInput
              key={`${format.id}-${key}`}
              label={t.labels.calibration.fields[key]}
              value={value[key]}
              min={min}
              max={max}
              onChange={(n) => onChange({ ...value, [key]: clampCalibrationValue(format, key, n) })}
            />
          );
        })}
      </div>
      {(overflow.right || overflow.bottom) && (
        <p role="alert" className="flex gap-2 rounded-lg bg-warn-soft p-3 text-sm text-ink">
          <TriangleExclamationPoint className="size-5 shrink-0" aria-hidden />
          <span>
            {overflow.right ? t.labels.calibration.overflowRight : t.labels.calibration.overflowBottom}
          </span>
        </p>
      )}
    </section>
  );
}

/** The switch “keep centred in the label” (default: on), kept on this device like the margin. */
function useCentered(): [boolean, (value: boolean) => void] {
  const [value, setValue] = useState(() => {
    try {
      return localStorage.getItem(CENTERED_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const set = (next: boolean) => {
    setValue(next);
    try {
      localStorage.setItem(CENTERED_KEY, next ? '1' : '0');
    } catch {
      // Private mode: the value only lasts until the page is closed.
    }
  };
  return [value, set];
}

/** Input for the printer margin; applies a valid number at once and shows the scale it leads to. */
function EdgeOffsetField({
  value,
  onChange,
  centered,
  onCenteredChange,
  scale,
}: {
  value: number;
  onChange: (value: number) => void;
  centered: boolean;
  onCenteredChange: (value: boolean) => void;
  scale: number;
}) {
  const t = useT();
  const language = useLanguage();
  const id = useId();
  const [text, setText] = useState(() => toInputString(value, language));
  const parsed = parseNumber(text);
  const valid = parsed !== null && parsed >= 0 && parsed <= MAX_EDGE_OFFSET;
  return (
    <section className="card space-y-3 p-4" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} className="section-title px-0">
        {t.labels.edgeOffset}
      </h2>
      <p className="muted text-sm">{t.labels.edgeOffsetHint}</p>
      <div className="flex items-center gap-2">
        <input
          id={id}
          aria-labelledby={`${id}-heading`}
          className={cn('input w-24 tabular-nums', !valid && 'input-invalid')}
          inputMode="decimal"
          value={text}
          onChange={(e) => {
            const next = e.target.value.replace(/[^\d.,]/g, '');
            setText(next);
            const n = parseNumber(next);
            if (n !== null && n >= 0 && n <= MAX_EDGE_OFFSET) onChange(clampEdgeOffset(n));
          }}
          onBlur={() => setText(toInputString(value, language))}
        />
        <span className="muted text-sm">mm</span>
      </div>
      {!valid && <p className="text-sm text-bad">{t.labels.edgeOffsetInvalid(MAX_EDGE_OFFSET)}</p>}
      <button
        type="button"
        role="switch"
        aria-checked={centered}
        onClick={() => onCenteredChange(!centered)}
        className="flex min-h-14 w-full items-center gap-3 rounded-field border border-line px-3 text-left"
      >
        <span className="flex-1">
          <span className="block font-medium">{t.labels.keepCentered}</span>
          <span className="muted block text-xs">{t.labels.keepCenteredHint}</span>
        </span>
        <span className={cn('toggle', centered && 'toggle-on')} aria-hidden>
          <span />
        </span>
      </button>
      <p className="muted text-sm">{t.labels.contentScale(Math.round(scale * 100))}</p>
    </section>
  );
}

const PX_PER_MM = 96 / 25.4;
const mm = (value: number) => `${value}mm`;

/** QR codes as data URLs, by content (a link or a short code); error correction M. */
function useQrCodes(contents: string[]): Map<string, string> {
  const [codes, setCodes] = useState(() => new Map<string, string>());
  const key = contents.join('\n');
  useEffect(() => {
    let cancelled = false;
    const missing = contents.filter((c) => !codes.has(c));
    if (missing.length === 0) return;
    void Promise.all(
      missing.map(async (content) => {
        // Upper-case short codes: `qrcode` picks the alphanumeric mode for them by itself.
        const svg = await QRCode.toString(content, { type: 'svg', errorCorrectionLevel: 'M', margin: 0 });
        return [content, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`] as const;
      }),
    ).then((entries) => {
      if (!cancelled) setCodes((prev) => new Map([...prev, ...entries]));
    });
    return () => {
      cancelled = true;
    };
    // `key` stands for the list of contents; new codes are only added for missing ones.
  }, [key]);
  return codes;
}

/** Sizes per format in mm (fonts in pt). The QR code stays at a size that scans reliably from a phone. */
interface LabelLayout {
  qr: number;
  gap: number;
  title: number;
  small: number;
  number: number;
}

const LAYOUTS: Record<'sheet' | 'roll62' | 'tiny', LabelLayout> = {
  sheet: { qr: 24, gap: 2.5, title: 12, small: 8, number: 10 },
  roll62: { qr: 20, gap: 2, title: 10.5, small: 7.5, number: 9 },
  // 25.4 × 10 mm (insets: `padding` of the format, 1.5 mm on the left, 0.8 mm elsewhere). The QR code is a short
  // code of 21 × 21 modules (`shortCode`), 7.2 mm high (0.34 mm per module); the number as large as the column
  // next to it allows (14.9 mm by default), the name in one 5.5 pt line (≈ 1.9 mm).
  tiny: { qr: 7.2, gap: 1, title: 5.5, small: 5.5, number: 15 },
};

// Black on white for every printer; grey only for secondary text (thermal printers dither it, so not too light).
const INK = '#000';
const MUTED = '#3f3f46';

const exactColors: CSSProperties = { printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' };

/** Both 70 mm A4 sheets share one layout. The mini label has its own and does not use it. */
const layoutFor = (format: LabelFormat): LabelLayout =>
  format.id === 'roll62' ? LAYOUTS.roll62 : format.id === 'a4-25x10' ? LAYOUTS.tiny : LAYOUTS.sheet;

/** The sheets of tiny labels have more slots than a grid of buttons can show: there row and column are chosen. */
const pickStartByRowAndColumn = (format: LabelFormat): boolean => format.rows > 10;

/** The mini label has room for about 13 mm of number: the longer the code, the smaller. */
function miniNumberSize(code: string): number {
  return code.length <= 3 ? 15 : code.length === 4 ? 12.5 : 10;
}

function QrImage({ qr, size }: { qr: string | undefined; size: number }) {
  return (
    <div style={{ width: mm(size), height: mm(size) }} className="shrink-0">
      {qr && <img src={qr} alt="" style={{ width: '100%', height: '100%' }} />}
    </div>
  );
}

function Label({
  label,
  format,
  qr,
  scale,
  at,
  boxWidth,
  boxHeight,
}: {
  label: LabelData;
  format: LabelFormat;
  qr: string | undefined;
  /** Scale and position of the content in the cell (see `placeContent`): the same scale for every label. */
  scale: number;
  at: { left: number; top: number };
  /** The content's box before scaling: the label minus the insets. */
  boxWidth: number;
  boxHeight: number;
}) {
  const language = useLanguage();
  const frame: CSSProperties = {
    width: mm(format.width),
    height: mm(format.height),
    color: INK,
    background: '#fff',
    hyphens: 'auto',
  };

  if (format.id === 'a4-25x10') {
    // 25.4 × 10 mm: QR code on the left, the number large next to it, the name in one line below.
    const layout = layoutFor(format);
    const textWidth = boxWidth - layout.qr - layout.gap;
    const number = label.code;
    const name = label.content.title.trim();
    return (
      <div
        lang={language}
        className="flex items-center overflow-hidden"
        style={{
          position: 'absolute',
          left: mm(at.left),
          top: mm(at.top),
          width: mm(boxWidth),
          height: mm(boxHeight),
          color: INK,
          background: '#fff',
          transform: scale === 1 ? undefined : `scale(${scale})`,
          transformOrigin: '0 0',
          gap: mm(layout.gap),
        }}
      >
        <QrImage qr={qr} size={layout.qr} />
        <div className="flex min-w-0 flex-1 flex-col justify-center" style={{ gap: '0.4mm' }}>
          <p
            style={{
              fontSize: `${fitLineSize(number, textWidth, layout.number, 7)}pt`,
              fontWeight: 800,
              lineHeight: 1,
            }}
            className="code-text tabular-nums whitespace-nowrap"
          >
            {number}
          </p>
          {name && (
            <p
              style={{ fontSize: `${layout.small}pt`, fontWeight: 600, lineHeight: 1.2 }}
              className="truncate"
            >
              {name}
            </p>
          )}
        </div>
      </div>
    );
  }

  if (format.id === 'mini') {
    // Too small for text: QR code and the number, as large as it fits.
    return (
      <div
        lang={language}
        className="flex items-center overflow-hidden"
        style={{ ...frame, padding: '1mm', gap: '1.5mm' }}
      >
        <QrImage qr={qr} size={format.height - 2} />
        <p
          style={{ fontSize: `${miniNumberSize(label.code)}pt`, fontWeight: 800, lineHeight: 1 }}
          className="code-text min-w-0 break-all"
        >
          {label.code}
        </p>
      </div>
    );
  }

  const layout = layoutFor(format);
  const { overline, title, swatch, subtitle, specs } = label.content;
  const pt = (size: number) => `${size}pt`;
  // With specs the header stays at the top and the specs at the bottom, so labels of a sheet line up;
  // without them the text is centred next to the QR code.
  const hasSpecs = specs.length > 0;
  const swatchSize = layout.title * 0.3; // ≈ the cap height of the title in mm
  // Width of the text column; the title shrinks until its longest word fits into it.
  // The content is laid out in its box (the cell minus the insets) and scaled as a whole.
  const textWidth = boxWidth - layout.qr - layout.gap - (swatch ? swatchSize + 1.2 : 0);
  const titleSize = fitFontSize(
    title,
    textWidth,
    label.kind === 'location' ? layout.title + 1.5 : layout.title,
    7,
  );

  return (
    <div
      lang={language}
      className="flex items-stretch overflow-hidden"
      style={{
        position: 'absolute',
        left: mm(at.left),
        top: mm(at.top),
        width: mm(boxWidth),
        height: mm(boxHeight),
        color: INK,
        background: '#fff',
        hyphens: 'auto',
        transform: scale === 1 ? undefined : `scale(${scale})`,
        transformOrigin: '0 0',
        gap: mm(layout.gap),
      }}
    >
      <div className="flex shrink-0 flex-col items-center justify-center" style={{ gap: '0.8mm' }}>
        <QrImage qr={qr} size={layout.qr} />
        <p
          style={{ fontSize: pt(layout.number), fontWeight: 800, lineHeight: 1, letterSpacing: '0.02em' }}
          className="code-text tabular-nums whitespace-nowrap"
        >
          {label.code}
        </p>
      </div>

      <div
        className={cn('flex min-w-0 flex-1 flex-col', hasSpecs ? 'justify-between' : 'justify-center')}
        style={{ gap: '1mm' }}
      >
        <div className="min-w-0">
          {overline && (
            <p
              style={{
                fontSize: pt(layout.small - 0.5),
                lineHeight: 1.2,
                color: MUTED,
                marginBottom: '0.4mm',
              }}
              className="line-clamp-1 break-words"
            >
              {overline} ›
            </p>
          )}
          <div className="flex items-start" style={{ gap: '1.2mm' }}>
            {swatch && (
              <span
                aria-hidden
                className="shrink-0 rounded-full"
                style={{
                  ...exactColors,
                  width: mm(swatchSize),
                  height: mm(swatchSize),
                  marginTop: mm(layout.title * 0.06),
                  background: swatch,
                  border: `0.25mm solid ${INK}`,
                }}
              />
            )}
            <p
              style={{
                fontSize: pt(titleSize),
                fontWeight: 800,
                lineHeight: 1.12,
              }}
              className={cn('min-w-0 break-words', subtitle || hasSpecs ? 'line-clamp-2' : 'line-clamp-3')}
            >
              {title}
            </p>
          </div>
          {subtitle && (
            <p
              style={{ fontSize: pt(layout.small), lineHeight: 1.2, fontWeight: 600, marginTop: '0.6mm' }}
              className={cn('break-words', hasSpecs ? 'line-clamp-1' : 'line-clamp-3')}
            >
              {subtitle}
            </p>
          )}
        </div>

        {hasSpecs && (
          <dl
            className="grid items-baseline"
            style={{
              gridTemplateColumns: 'auto minmax(0, 1fr)',
              columnGap: '1.5mm',
              rowGap: '0.3mm',
              borderTop: `0.2mm solid ${INK}`,
              paddingTop: '0.8mm',
              lineHeight: 1.15,
            }}
          >
            {specs.map((spec) => (
              <div key={spec.label} className="contents">
                <dt
                  style={{ fontSize: pt(layout.small - 1), color: MUTED, letterSpacing: '0.04em' }}
                  className="uppercase"
                >
                  {spec.label}
                </dt>
                <dd style={{ fontSize: pt(layout.small), fontWeight: 700 }} className="truncate tabular-nums">
                  {spec.value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </div>
  );
}

function Page({
  page,
  format,
  codes,
  placement,
  last,
  outline,
}: {
  page: (LabelData | null)[];
  format: LabelFormat;
  codes: Map<string, string>;
  placement: ContentPlacement;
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
            {label && (
              <Label
                label={label}
                format={format}
                qr={codes.get(label.qr)}
                scale={placement.scale}
                at={placement.at(index)}
                boxWidth={placement.boxWidth}
                boxHeight={placement.boxHeight}
              />
            )}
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
  const [edgeOffset, setEdgeOffset] = useEdgeOffset();
  const [centered, setCentered] = useCentered();

  const [storedFormat, setStoredFormat] = useStoredFormat();
  // An address with `format=` wins; without one the format last chosen on this device applies.
  const baseFormat = labelFormat(params.get('format') ?? storedFormat);
  const [calibration, setCalibration] = useCalibration(baseFormat);
  // Every position below comes from the calibrated format (its defaults are the format's own values).
  const format = useMemo(() => calibrate(baseFormat, calibration), [baseFormat, calibration]);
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
      result.push({
        key: `l${id}`,
        kind: 'location',
        id,
        code: loc.code,
        qr: qrContent(format, base, 'location', id),
        content: locationLabelContent(loc),
      });
    }
    for (const id of itemIds) {
      const item = byItem.get(id);
      if (!item) continue;
      result.push({
        key: `i${id}`,
        kind: 'item',
        id,
        code: item.code,
        qr: qrContent(format, base, 'item', id),
        content: itemLabelContent(categoryIndex, item),
      });
    }
    return result;
  }, [items, locations, params, base, categoryIndex, format]);

  const codes = useQrCodes(labels.map((l) => l.qr));
  const pages = paginate(labels, format, start);
  // Not before the base address is known (or cannot be loaded: then the current address is the best guess).
  const ready = !status.isPending && labels.every((l) => codes.has(l.qr));
  const perPage = slotsPerPage(format);
  const placement = useMemo(
    () => placeContent(format, contentInsets(format), edgeOffset, centered),
    [format, edgeOffset, centered],
  );

  return (
    <div>
      <title>{`${t.labels.title} · ${appName()}`}</title>
      {/* Page size and margins for printing, matching the format. */}
      <style>{`@page { size: ${format.pageWidth}mm ${format.pageHeight}mm; margin: 0; }`}</style>

      <div className="print:hidden">
        <InventoryHeader subtitle={t.labels.summary(labels.length, pages.length)} />
        <div className="grid gap-5 px-3 pb-8 lg:grid-cols-[minmax(0,22rem)_1fr] lg:gap-6 lg:px-6 xl:grid-cols-[minmax(0,26rem)_1fr]">
          <div className="min-w-0 space-y-5">
            <section className="card space-y-3 p-4" aria-labelledby="format-heading">
              <h2 id="format-heading" className="section-title px-0">
                {t.labels.format}
              </h2>
              <div role="radiogroup" aria-labelledby="format-heading" className="space-y-2">
                {LABEL_FORMATS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    role="radio"
                    aria-checked={f.id === format.id}
                    onClick={() => {
                      setStoredFormat(f.id);
                      update({ format: f.id, start: null });
                    }}
                    className={cn(
                      'flex min-h-14 w-full items-center gap-3 rounded-field border px-3 py-2 text-left',
                      f.id === format.id
                        ? 'border-mark bg-accent-soft ring-[0.5px] ring-mark'
                        : 'border-line',
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{t.labels.formats[f.id].name}</span>
                      <span className="muted block text-xs">{t.labels.formats[f.id].description}</span>
                    </span>
                    {f.id === format.id && <Check className="size-5 text-accent-ink" aria-hidden />}
                  </button>
                ))}
              </div>
            </section>

            {perPage > 1 && (
              <section className="card space-y-3 p-4" aria-labelledby="start-heading">
                <h2 id="start-heading" className="section-title px-0">
                  {t.labels.firstFree}
                </h2>
                {pickStartByRowAndColumn(format) ? (
                  <StartRowColumn
                    format={format}
                    start={Math.min(start, perPage - 1)}
                    onChange={(i) => update({ start: i === 0 ? null : String(i) })}
                  />
                ) : (
                  <>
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
                          aria-label={t.labels.slot(
                            Math.floor(i / format.columns) + 1,
                            (i % format.columns) + 1,
                          )}
                          onClick={() => update({ start: i === 0 ? null : String(i) })}
                          className={cn(
                            'h-6 rounded border',
                            i < start
                              ? 'border-stone-200 bg-stone-200 dark:border-stone-700 dark:bg-stone-700'
                              : 'border-stone-300 dark:border-stone-600',
                            i === Math.min(start, perPage - 1) && 'border-mark bg-mark',
                          )}
                        />
                      ))}
                    </div>
                  </>
                )}
              </section>
            )}

            {isCalibratable(baseFormat) && (
              <CalibrationFields
                format={baseFormat}
                calibrated={format}
                value={calibration}
                onChange={setCalibration}
              />
            )}

            {perPage > 1 && (
              <EdgeOffsetField
                value={edgeOffset}
                onChange={setEdgeOffset}
                centered={centered}
                onCenteredChange={setCentered}
                scale={placement.scale}
              />
            )}

            <section className="card space-y-3 p-4" aria-labelledby="selection-heading">
              <h2 id="selection-heading" className="section-title px-0">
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
                        <span className="figure code-text muted">{label.code}</span> {label.content.title}
                      </span>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        aria-label={t.labels.remove(label.content.title)}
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
                  {t.labels.items}
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setPicker('locations')}>
                  {t.labels.locations}
                </button>
              </div>
            </section>
          </div>

          {/* min-w-0: the preview is as wide as its zoom makes it; without it a narrow phone scrolls sideways. */}
          <div className="min-w-0 space-y-4">
            {/* Short codes carry no address: nothing a phone could fail to reach. */}
            {!format.shortCode && isLocalBase(base) && (
              <p role="alert" className="flex gap-2 rounded-lg bg-warn-soft p-3 text-sm text-ink">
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
              {t.labels.print}
            </button>
            <p className="muted text-xs">{t.labels.printHint}</p>
            {pages.slice(0, 2).map((page, i) => (
              <Preview key={i} format={format}>
                <Page page={page} format={format} codes={codes} placement={placement} last outline />
              </Preview>
            ))}
            {pages.length > 2 && <p className="muted text-sm">{t.labels.morePages(pages.length - 2)}</p>}
          </div>
        </div>
      </div>

      {/* Only in print: the pages at their actual size. */}
      <div className="hidden print:block">
        {pages.map((page, i) => (
          <Page
            key={i}
            page={page}
            format={format}
            codes={codes}
            placement={placement}
            last={i === pages.length - 1}
          />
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

/** First free label of a sheet with many slots: row and column, each a native select (calm on a phone). */
function StartRowColumn({
  format,
  start,
  onChange,
}: {
  format: LabelFormat;
  start: number;
  onChange: (index: number) => void;
}) {
  const t = useT();
  const id = useId();
  const row = Math.floor(start / format.columns);
  const column = start % format.columns;
  const options = (count: number) =>
    Array.from({ length: count }, (_, i) => (
      <option key={i} value={i}>
        {i + 1}
      </option>
    ));
  return (
    <>
      <p className="muted text-sm">{t.labels.firstFreeHintRowColumn}</p>
      <div className="grid grid-cols-2 gap-3">
        <label htmlFor={`${id}-row`} className="space-y-1">
          <span className="block text-sm font-medium">{t.labels.startRow(format.rows)}</span>
          <select
            id={`${id}-row`}
            className="input tabular-nums"
            value={row}
            onChange={(e) => onChange(Number(e.target.value) * format.columns + column)}
          >
            {options(format.rows)}
          </select>
        </label>
        <label htmlFor={`${id}-column`} className="space-y-1">
          <span className="block text-sm font-medium">{t.labels.startColumn(format.columns)}</span>
          <select
            id={`${id}-column`}
            className="input tabular-nums"
            value={column}
            onChange={(e) => onChange(row * format.columns + Number(e.target.value))}
          >
            {options(format.columns)}
          </select>
        </label>
      </div>
      <p className="muted text-sm">{t.labels.startSlot(start + 1, slotsPerPage(format))}</p>
    </>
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
      <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-2 hover:bg-raised">
        <input
          type="checkbox"
          className="size-5 shrink-0 accent-accent"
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
              <span className="code-text">{item.code}</span> · {item.location_path ?? t.item.noLocation}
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
                  <span className="code-text muted block text-xs">{loc.code}</span>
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
