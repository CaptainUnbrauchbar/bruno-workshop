// Files in the job form: choose new ones (3D model, photo, PDF) and mark existing ones for removal.
// Photos are shrunk at once, so that size and errors are known before saving.
// The upload happens only on saving (JobFormPage). For 3D models the browser computes volume and dimensions
// (filament estimate) and offers a 3D preview.

import { Box, Camera, FileBox, FileText, LoaderCircle, Undo2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  FILE_RULES,
  MAX_FILES_PER_JOB,
  fileKindForName,
  replaceExtension,
  sanitizeFilename,
  type FileKind,
  type Printer,
} from '../../shared/jobs';
import type { JobFile } from '../../shared/schemas';
import { useT } from '../i18n';
import { cn } from '../lib/cn';
import { formatBytes, formatSize } from '../lib/format';
import type { ModelStats } from '../api/client';
import { compressImage } from '../lib/image';
import { analyzeSimpleModel, previewExtension } from '../lib/model';
import { toast } from '../lib/toast';
import { FileKindIcon } from './FileList';
import { ModelPreviewSheet, type ModelSource } from './ModelPreview';

export interface PendingFile {
  key: string;
  kind: FileKind;
  blob: Blob;
  name: string;
  /** Models only: volume and dimensions, if they can be evaluated. */
  stats?: ModelStats | null;
}

/** Volume and dimensions of a model; a 3MF project is read in its worker. Errors give `null`. */
async function modelStats(file: Blob, name: string): Promise<ModelStats | null> {
  const ext = previewExtension(name);
  if (!ext) return null;
  const reading = new AbortController();
  try {
    const buffer = await file.arrayBuffer();
    if (ext !== '3mf') return analyzeSimpleModel(name, buffer);
    const { openProject } = await import('../lib/project');
    const { project, measure } = await openProject(buffer, { signal: reading.signal });
    const stats = await measure(null);
    return stats && project.plates.length > 1 ? { ...stats, sizeMm: null } : stats;
  } catch {
    return null;
  } finally {
    // Ends the worker.
    reading.abort();
  }
}

let counter = 0;
const nextKey = () => `pending-${++counter}`;

interface FilePickerProps {
  printer: Printer;
  pending: PendingFile[];
  onAdd: (files: PendingFile[]) => void;
  onRemove: (key: string) => void;
  /** Editing: files saved already. */
  existing?: JobFile[];
  /** Colour of the chosen spool for the 3D preview. */
  color?: string | null;
  removedIds?: ReadonlySet<number>;
  onToggleExisting?: (id: number) => void;
  disabled?: boolean;
}

function Thumbnail({ blob }: { blob: Blob }) {
  const url = useMemo(() => URL.createObjectURL(blob), [blob]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return <img src={url} alt="" className="size-10 shrink-0 rounded-lg object-cover" />;
}

export function FilePicker({
  printer,
  pending,
  onAdd,
  onRemove,
  existing = [],
  removedIds = new Set(),
  onToggleExisting,
  color,
  disabled,
}: FilePickerProps) {
  const t = useT();
  const [preview, setPreview] = useState<{
    name: string;
    source: ModelSource;
    stats: ModelStats | null;
  } | null>(null);
  const modelRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const pdfRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const kept = existing.filter((f) => !removedIds.has(f.id)).length;
  const free = MAX_FILES_PER_JOB - kept - pending.length;

  async function handle(event: ChangeEvent<HTMLInputElement>, kind: FileKind) {
    const files = [...(event.target.files ?? [])];
    event.target.value = ''; // the same file can be chosen again
    if (files.length === 0) return;
    if (files.length > free) {
      toast.error(t.files.tooMany(MAX_FILES_PER_JOB, Math.max(0, free)));
      files.splice(Math.max(0, free));
    }
    const added: PendingFile[] = [];
    for (const [index, file] of files.entries()) {
      const name = sanitizeFilename(file.name);
      try {
        if (kind === 'image') {
          setBusy(
            files.length > 1 ? t.files.shrinkingPhotoOf(index + 1, files.length) : t.files.shrinkingPhoto,
          );
          const { blob, ext } = await compressImage(file);
          added.push({ key: nextKey(), kind, blob, name: replaceExtension(name, ext) });
          continue;
        }
        if (fileKindForName(name) !== kind) {
          toast.error(t.files.allowed(name, FILE_RULES[kind].extensions.map((e) => `.${e}`).join(', ')));
          continue;
        }
        if (file.size > FILE_RULES[kind].maxBytes) {
          toast.error(t.files.tooLarge(name, formatBytes(FILE_RULES[kind].maxBytes)));
          continue;
        }
        if (file.size === 0) {
          toast.error(t.files.empty(name));
          continue;
        }
        if (kind === 'model' && previewExtension(name)) {
          setBusy(
            files.length > 1 ? t.files.checkingModelOf(index + 1, files.length) : t.files.checkingModel,
          );
          added.push({ key: nextKey(), kind, blob: file, name, stats: await modelStats(file, name) });
          continue;
        }
        added.push({ key: nextKey(), kind, blob: file, name });
      } catch (err) {
        toast.error(t.files.failed(name, err instanceof Error ? err.message : null));
      }
    }
    setBusy(null);
    if (added.length > 0) onAdd(added);
  }

  const buttons: {
    kind: FileKind;
    label: string;
    icon: typeof Camera;
    ref: typeof modelRef;
    accept: string;
  }[] = [
    {
      kind: 'model',
      label: t.api.fileKind.model,
      icon: FileBox,
      ref: modelRef,
      accept: '.stl,.3mf,.obj,.step,.stp',
    },
    { kind: 'image', label: t.api.fileKind.image, icon: Camera, ref: photoRef, accept: 'image/*' },
    {
      kind: 'document',
      label: t.api.fileKind.document,
      icon: FileText,
      ref: pdfRef,
      accept: 'application/pdf,.pdf',
    },
  ];
  // The fitting kind of file first: the model for 3D printing, the PDF for paper printing.
  const ordered = printer === '3d' ? buttons : [buttons[2], buttons[1], buttons[0]];

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2">
        {ordered.map((b) =>
          b ? (
            <button
              key={b.kind}
              type="button"
              className="btn btn-secondary px-2"
              onClick={() => b.ref.current?.click()}
              disabled={disabled || busy !== null || free <= 0}
            >
              <b.icon className="size-5 shrink-0" aria-hidden />
              <span className="truncate">{b.label}</span>
            </button>
          ) : null,
        )}
        {buttons.map((b) => (
          <input
            key={b.kind}
            ref={b.ref}
            type="file"
            multiple
            accept={b.accept}
            className="hidden"
            onChange={(e) => void handle(e, b.kind)}
            aria-label={t.files.choose(b.label)}
          />
        ))}
      </div>
      <p className="muted text-xs">
        {t.files.limits(formatBytes(FILE_RULES.model.maxBytes), formatBytes(FILE_RULES.document.maxBytes))}
      </p>

      {busy && (
        <p className="flex items-center gap-2 text-sm font-medium" role="status">
          <LoaderCircle className="size-4 animate-spin" aria-hidden />
          {busy}
        </p>
      )}

      {(existing.length > 0 || pending.length > 0) && (
        <ul className="card divide-y divide-stone-200 dark:divide-stone-800">
          {existing.map((file) => {
            const removed = removedIds.has(file.id);
            return (
              <li key={file.id} className="flex min-h-14 items-center gap-3 px-3 py-2">
                {file.kind === 'image' ? (
                  <img
                    src={file.url}
                    alt=""
                    className={cn('size-10 rounded-lg object-cover', removed && 'opacity-40')}
                  />
                ) : (
                  <FileKindIcon kind={file.kind} className="size-6 shrink-0 text-accent-ink" />
                )}
                <span className={cn('min-w-0 flex-1', removed && 'line-through opacity-60')}>
                  <span className="block truncate text-sm font-medium">{file.filename}</span>
                  <span className="muted block text-xs">
                    {removed
                      ? t.files.removedOnSave
                      : [formatBytes(file.size), file.size_mm && formatSize(file.size_mm)]
                          .filter(Boolean)
                          .join(' · ')}
                  </span>
                </span>
                {file.kind === 'model' && previewExtension(file.filename) && !removed && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    onClick={() =>
                      setPreview({
                        name: file.filename,
                        source: { url: file.url },
                        stats:
                          file.volume_cm3 !== null && file.size_mm
                            ? { volumeCm3: file.volume_cm3, sizeMm: file.size_mm }
                            : null,
                      })
                    }
                    aria-label={t.files.previewOf(file.filename)}
                  >
                    <Box className="size-4" />
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost btn-icon btn-sm"
                  onClick={() => onToggleExisting?.(file.id)}
                  disabled={disabled}
                  aria-label={removed ? t.files.keep(file.filename) : t.files.remove(file.filename)}
                >
                  {removed ? <Undo2 className="size-4" /> : <X className="size-4" />}
                </button>
              </li>
            );
          })}
          {pending.map((file) => (
            <li key={file.key} className="flex min-h-14 items-center gap-3 px-3 py-2">
              {file.kind === 'image' ? (
                <Thumbnail blob={file.blob} />
              ) : (
                <FileKindIcon kind={file.kind} className="size-6 shrink-0 text-accent-ink" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{file.name}</span>
                <span className="muted block text-xs">
                  {[
                    t.files.newFile,
                    formatBytes(file.blob.size),
                    file.stats?.sizeMm && formatSize(file.stats.sizeMm),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              {file.kind === 'model' && previewExtension(file.name) && (
                <button
                  type="button"
                  className="btn btn-ghost btn-icon btn-sm"
                  onClick={() =>
                    setPreview({ name: file.name, source: { blob: file.blob }, stats: file.stats ?? null })
                  }
                  aria-label={t.files.previewOf(file.name)}
                >
                  <Box className="size-4" />
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                onClick={() => onRemove(file.key)}
                disabled={disabled}
                aria-label={t.files.remove(file.name)}
              >
                <X className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <ModelPreviewSheet
        open={preview !== null}
        onClose={() => setPreview(null)}
        name={preview?.name ?? ''}
        source={preview?.source ?? null}
        stats={preview?.stats}
        color={color}
      />
    </div>
  );
}
