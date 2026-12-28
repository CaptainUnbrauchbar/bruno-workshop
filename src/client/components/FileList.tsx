// Files of a job on the detail page: photos as a grid (tap = large), models with a 3D preview (tap) and the download as
// a button of its own; what has no preview (PDFs, other models) is downloaded with a tap. Deleted files (retention
// period) stay visible, greyed out.

import { Download, FileBox, FileText, ImageOff, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { JobFile } from '../../shared/schemas';
import { isSlicedFile, SLICING_OLD_BRIDGE, sliceableFormat } from '../../shared/slicing';
import { getT, useT } from '../i18n';
import { formatBytes, formatDate, formatSize, formatVolume } from '../lib/format';
import { previewExtension } from '../lib/model';
import { BottomSheet } from './BottomSheet';
import { ModelPreviewSheet } from './ModelPreview';

export function FileKindIcon({ kind, className }: { kind: JobFile['kind']; className?: string }) {
  const Icon = kind === 'document' ? FileText : FileBox;
  return <Icon className={className} aria-hidden />;
}

function fileDetails(file: JobFile): string {
  const parts = [getT().api.fileKind[file.kind], formatBytes(file.size)];
  if (file.size_mm) parts.push(formatSize(file.size_mm));
  if (file.volume_cm3 !== null) parts.push(formatVolume(file.volume_cm3));
  return parts.join(' · ');
}

/** Whether a request can be printed from this file directly (the slicing view, AP-61): every model that is not
 * deleted, of a format the bridge slices (`model_formats`; only STL until it is known). A request with several models
 * has "Print now" on each, as one slicing takes one model. */
export function isSliceableModel(
  file: JobFile,
  formats: readonly string[] = SLICING_OLD_BRIDGE.model_formats,
): boolean {
  const format = sliceableFormat(file.filename);
  return !file.deleted_at && file.kind === 'model' && format !== null && formats.includes(format);
}

export function FileList({
  files,
  color,
  printNow,
  formats,
  actionLabel,
  slicedHint,
}: {
  files: JobFile[];
  color?: string | null;
  /** The address of the slicing view for a file with "Print now" (admins, a bridge that slices): every model that
   * can be sliced (`isSliceableModel`) gets the button. */
  printNow?: ((file: JobFile) => string) | null;
  /** What the bridge slices (`model_formats`). */
  formats?: readonly string[];
  /** The button's word instead of "Print now" (a person slicing their own request: "Slice"). */
  actionLabel?: string;
  /** Said of a file that is sliced already, instead of the button. */
  slicedHint?: string;
}) {
  const t = useT();
  const [viewing, setViewing] = useState<JobFile | null>(null);
  const [model, setModel] = useState<JobFile | null>(null);
  const live = files.filter((f) => !f.deleted_at);
  const deleted = files.filter((f) => f.deleted_at);
  const images = live.filter((f) => f.kind === 'image');
  const others = live.filter((f) => f.kind !== 'image');

  return (
    <div className="space-y-3">
      {images.length > 0 && (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {images.map((file) => (
            <li key={file.id}>
              <button
                type="button"
                className="block aspect-square w-full overflow-hidden rounded-xl bg-stone-200 dark:bg-stone-800"
                onClick={() => setViewing(file)}
                aria-label={t.files.showPhoto(file.filename)}
              >
                <img
                  src={file.url}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="size-full object-cover"
                />
              </button>
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <ul className="card divide-y divide-stone-200 dark:divide-stone-800">
          {others.map((file) => {
            const preview = file.kind === 'model' && previewExtension(file.filename) !== null;
            const row =
              'flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2 pr-2 pl-4 text-left hover:bg-stone-50 dark:hover:bg-stone-800/40';
            const about = (
              <>
                <FileKindIcon kind={file.kind} className="size-6 shrink-0 text-accent-ink" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{file.filename}</span>
                  <span className="muted block text-xs">{fileDetails(file)}</span>
                  {slicedHint && isSlicedFile(file.filename) && (
                    <span className="muted block text-xs">{slicedHint}</span>
                  )}
                </span>
              </>
            );
            return (
              <li key={file.id} className="flex items-center">
                {preview ? (
                  <button type="button" className={row} onClick={() => setModel(file)}>
                    <span className="sr-only">{t.files.preview}: </span>
                    {about}
                  </button>
                ) : (
                  <a href={file.url} download={file.filename} className={row}>
                    {about}
                    <Download className="muted mr-2 size-5 shrink-0" aria-label={t.files.download} />
                  </a>
                )}
                {printNow && isSliceableModel(file, formats) && (
                  <Link to={printNow(file)} className="btn btn-tonal btn-sm mr-1 shrink-0">
                    {actionLabel ?? t.slicing.printNow}
                    <span className="sr-only"> ({file.filename})</span>
                  </Link>
                )}
                {preview && (
                  <a
                    href={file.url}
                    download={file.filename}
                    className="btn btn-ghost btn-icon mr-1 shrink-0"
                    aria-label={t.files.downloadOf(file.filename)}
                    title={t.files.download}
                  >
                    <Download className="muted size-5" aria-hidden />
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {deleted.length > 0 && (
        <ul className="card divide-y divide-stone-200 opacity-70 dark:divide-stone-800">
          {deleted.map((file) => (
            <li key={file.id} className="flex min-h-12 items-center gap-3 px-4 py-2">
              <Trash2 className="muted size-5 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm line-through">{file.filename}</span>
                <span className="muted block text-xs">
                  {fileDetails(file)} · {t.files.deletedOn(formatDate((file.deleted_at ?? '').slice(0, 10)))}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}

      <ModelPreviewSheet
        open={model !== null}
        onClose={() => setModel(null)}
        name={model?.filename ?? ''}
        source={model ? { url: model.url } : null}
        color={color}
        stats={
          model && model.volume_cm3 !== null && model.size_mm
            ? { volumeCm3: model.volume_cm3, sizeMm: model.size_mm }
            : null
        }
        footer={
          model && (
            <a href={model.url} download={model.filename} className="btn btn-secondary flex-1">
              {t.files.downloadSize(formatBytes(model.size))}
            </a>
          )
        }
      />

      <BottomSheet
        open={viewing !== null}
        onClose={() => setViewing(null)}
        title={viewing?.filename ?? t.files.photo}
        footer={
          viewing && (
            <a href={viewing.url} download={viewing.filename} className="btn btn-secondary flex-1">
              {t.files.downloadSize(formatBytes(viewing.size))}
            </a>
          )
        }
      >
        {viewing ? (
          <img
            src={viewing.url}
            alt={viewing.filename}
            className="max-h-[70dvh] w-full rounded-2xl bg-stone-100 object-contain dark:bg-stone-800"
          />
        ) : (
          <ImageOff className="muted mx-auto size-10" aria-hidden />
        )}
      </BottomSheet>
    </div>
  );
}
