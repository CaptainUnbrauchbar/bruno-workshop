// Upload of a sliced file from this device into the bridge's queue (to-do `app-upload-to-bridge`): pick a
// `.gcode.3mf`, choose its plate when it holds several, watch the upload and cancel it. The file goes from this
// browser straight to the bridge (`POST /api/jobs`); the Worker never sees it. The bridge queues it on hold and runs
// its pre-flight by itself; every refusal shows the bridge's own message. While the file is sent the sheet only
// closes through "Cancel upload" (leaving the page cancels it too). Once the whole file is sent there is no cancel:
// the bridge may queue it whatever the app does. If its answer then does not come (time-out, lost connection, the
// page left), the sheet closes onto the refreshed queue with a notice that the job may be there already, so the
// same file is not sent twice by mistake.

import { FileBox, LoaderCircle, Upload, XCircle } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ChangeEvent, type CSSProperties } from 'react';
import { UploadUnconfirmedError, type UploadProgress } from '../../api/bridge';
import { useBridgeUpload } from '../../api/bridgeQueries';
import { useLanguage, useT } from '../../i18n';
import type { BridgeSettings } from '../../lib/bridge';
import { bridgeActionErrorMessage } from '../../lib/bridgeQueue';
import { BRIDGE_UPLOAD_MAX_BYTES } from '../../../shared/printer';
import {
  plateChoice,
  plateToSend,
  readSlicedPlates,
  SLICED_FILE_ACCEPT,
  uploadBytes,
  uploadFileProblem,
  uploadPercent,
  type PlateChoice,
} from '../../lib/bridgeUpload';
import { cn } from '../../lib/cn';
import { formatBytes, formatNumber } from '../../lib/format';
import { showToast, toast } from '../../lib/toast';
import { BottomSheet } from '../BottomSheet';

interface BridgeUploadSheetProps {
  open: boolean;
  onClose: () => void;
  settings: BridgeSettings;
  revision: number;
}

/** The plates of the picked file: being read, or what the upload asks about them. */
type Plates = { reading: true } | { reading: false; choice: PlateChoice };

const NO_PLATES: Plates = { reading: false, choice: { kind: 'unknown' } };

/** The notice that an upload may be queued without an answer is long and matters: it stays longer than a toast. */
const UNCONFIRMED_TOAST_MS = 12_000;

export function BridgeUploadSheet({ open, onClose, settings, revision }: BridgeUploadSheetProps) {
  const t = useT();
  const u = t.bridgeUpload;
  const lang = useLanguage();
  const upload = useBridgeUpload(settings, revision);
  const inputId = useId();
  const plateLabelId = useId();

  const [file, setFile] = useState<File | null>(null);
  const [plates, setPlates] = useState<Plates>(NO_PLATES);
  const [chosen, setChosen] = useState<number | null>(null);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  /** Counts the picks: the plates of a file replaced meanwhile are dropped. */
  const pickCount = useRef(0);

  // Leaving the page (or the tab of the queue) cancels a running upload.
  useEffect(() => () => abort.current?.abort(), []);

  const uploading = progress !== null;
  const problem = file ? uploadFileProblem(file) : null;
  const valid = file !== null && problem === null;
  const choice = plates.reading ? null : plates.choice;
  const plate = choice ? plateToSend(choice, chosen) : undefined;
  const ready = valid && choice !== null && (choice.kind !== 'choose' || plate !== undefined);

  const reset = () => {
    pickCount.current += 1;
    setFile(null);
    setPlates(NO_PLATES);
    setChosen(null);
    setError(null);
    setNotice(null);
  };

  const close = () => {
    if (uploading) return;
    reset();
    onClose();
  };

  const pick = async (event: ChangeEvent<HTMLInputElement>) => {
    const picked = event.target.files?.[0] ?? null;
    event.target.value = ''; // the same file can be chosen again
    if (!picked) return;
    const count = ++pickCount.current;
    setFile(picked);
    setChosen(null);
    setError(null);
    setNotice(null);
    if (uploadFileProblem(picked) !== null) {
      setPlates(NO_PLATES);
      return;
    }
    setPlates({ reading: true });
    const read = await readSlicedPlates(picked);
    if (count !== pickCount.current) return;
    setPlates({ reading: false, choice: plateChoice(read) });
  };

  const submit = async () => {
    if (!file || !ready || uploading) return;
    const controller = new AbortController();
    abort.current = controller;
    setError(null);
    setNotice(null);
    setSent(false);
    setProgress({ loaded: 0, total: 0 });
    try {
      const job = await upload.mutateAsync({
        file,
        filename: file.name,
        plate,
        signal: controller.signal,
        onProgress: setProgress,
        onSent: () => setSent(true),
      });
      toast.success(u.done(job.filename));
      reset();
      onClose();
    } catch (err) {
      if (err instanceof UploadUnconfirmedError) {
        // The queue was fetched again before this (the mutation's onSettled): show it, not the same upload again.
        showToast({ message: u.unconfirmed(file.name), duration: UNCONFIRMED_TOAST_MS });
        reset();
        onClose();
      } else if (controller.signal.aborted) setNotice(u.cancelled);
      else setError(bridgeActionErrorMessage(err, t, window.location.origin));
    } finally {
      abort.current = null;
      setProgress(null);
      setSent(false);
    }
  };

  const percent = progress ? uploadPercent(progress) : null;
  const bytes = progress && file ? uploadBytes(progress, file.size, lang) : null;

  return (
    <BottomSheet
      open={open}
      onClose={close}
      title={u.title}
      footer={
        uploading ? (
          <>
            {!sent && (
              <button
                type="button"
                className="btn btn-secondary flex-1"
                onClick={() => abort.current?.abort()}
              >
                {u.cancelUpload}
              </button>
            )}
            <button type="button" className="btn btn-primary flex-1" disabled>
              <LoaderCircle className="size-4 animate-spin" aria-hidden />
              {sent ? u.checking : u.uploading}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-secondary flex-1" onClick={close}>
              {t.common.cancel}
            </button>
            <button
              type="button"
              className="btn btn-primary flex-1"
              disabled={!ready}
              onClick={() => void submit()}
            >
              {u.submit}
            </button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4">
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-field border border-bad/40 bg-bad-soft px-3.5 py-3 text-sm text-ink"
          >
            <XCircle className="mt-0.5 size-4 shrink-0 text-bad" aria-hidden />
            <div className="flex min-w-0 flex-col gap-1">
              <p className="m-0 font-medium">{u.refused}</p>
              <p className="m-0 break-words">{error}</p>
            </div>
          </div>
        )}
        {notice && (
          <p role="status" className="m-0 rounded-field bg-sunk px-3.5 py-3 text-sm text-ink-2">
            {notice}
          </p>
        )}

        <div className="flex flex-col gap-1.5">
          <span className="lbl">{u.fileLabel}</span>
          {file ? (
            <div className="flex min-w-0 items-center gap-3 rounded-field border border-line bg-sunk px-3.5 py-2.5">
              <FileBox className="size-5 shrink-0 text-muted" aria-hidden />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm font-medium break-all">{file.name}</span>
                <span className="figure muted text-xs">{formatBytes(file.size)}</span>
              </div>
            </div>
          ) : null}
          <label
            htmlFor={inputId}
            className={cn(
              'flex cursor-pointer items-center justify-center gap-2 rounded-field text-sm font-medium transition select-none has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus',
              file
                ? 'min-h-11 self-start px-3 text-ink-2 hover:bg-raised'
                : 'min-h-24 border border-dashed border-line-strong bg-surface px-4 text-ink hover:bg-raised',
              uploading && 'pointer-events-none opacity-40',
            )}
          >
            <Upload className="size-4 shrink-0" aria-hidden />
            {file ? u.chooseAnother : u.choose}
            <input
              id={inputId}
              type="file"
              accept={SLICED_FILE_ACCEPT}
              className="sr-only"
              disabled={uploading}
              onChange={(event) => void pick(event)}
            />
          </label>
          {problem ? (
            <p className="field-error m-0">
              {problem === 'not_sliced' ? u.notSliced : u.tooLarge(formatBytes(BRIDGE_UPLOAD_MAX_BYTES))}
            </p>
          ) : (
            !file && <p className="muted m-0 text-xs">{u.chooseHint}</p>
          )}
        </div>

        {valid && plates.reading && (
          <p className="muted m-0 flex items-center gap-2 text-sm" role="status">
            <LoaderCircle className="size-4 animate-spin" aria-hidden />
            {u.readingPlates}
          </p>
        )}

        {valid && choice?.kind === 'single' && (
          <div className="flex items-baseline gap-2 text-sm">
            <span className="lbl">{u.plateLabel}</span>
            <span className="figure">{formatNumber(choice.plate)}</span>
          </div>
        )}

        {valid && choice?.kind === 'choose' && (
          <div className="flex flex-col gap-2">
            <span id={plateLabelId} className="lbl">
              {u.plateLabel}
            </span>
            <p className="muted m-0 text-xs">{u.plateChooseHint}</p>
            <div role="group" aria-labelledby={plateLabelId} className="flex flex-wrap gap-2 py-1">
              {choice.plates.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={cn('chip', chosen === n && 'chip-active')}
                  aria-pressed={chosen === n}
                  disabled={uploading}
                  onClick={() => setChosen(n)}
                >
                  {u.plateOption(formatNumber(n))}
                </button>
              ))}
            </div>
          </div>
        )}

        {progress && (
          <div className="flex flex-col gap-1.5" role="status">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="figure font-semibold">
                {percent === null ? t.printer.dash : t.printer.percent(formatNumber(percent))}
              </span>
              {bytes && (
                <span className="figure muted text-xs">{u.progressBytes(bytes.sent, bytes.total)}</span>
              )}
            </div>
            <div
              className="layer-bar h-2"
              style={{ '--p': `${percent ?? 0}%` } as CSSProperties}
              role="progressbar"
              aria-label={u.progressLabel}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent ?? undefined}
            >
              <i />
            </div>
            {sent && <p className="muted m-0 text-xs">{u.checkingHint}</p>}
          </div>
        )}

        {valid && !uploading && <p className="muted m-0 text-xs">{u.onHoldHint}</p>}
      </div>
    </BottomSheet>
  );
}
