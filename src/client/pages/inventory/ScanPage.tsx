// QR scanner: rear camera, the native BarcodeDetector API or zxing-wasm (served locally), torch, and as a
// fallback entering the number. Loaded through lazy(), so that the main bundle stays small.

import { CameraOff, Flashlight, FlashlightOff, Hash, LoaderCircle, ScanQrCode } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { InventoryHeader } from '../../components/inventory/SectionNav';
import { cn } from '../../lib/cn';
import { getT, useT } from '../../i18n';
import { appName } from '../../lib/appConfig';
import { parseScanText, scanTargetPath } from '../../lib/inventory/scan';

interface QrDetector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}

interface NativeDetectorClass {
  new (options: { formats: string[] }): QrDetector;
  getSupportedFormats(): Promise<string[]>;
}

async function createDetector(): Promise<QrDetector> {
  const Native = (window as unknown as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
  if (Native) {
    try {
      if ((await Native.getSupportedFormats()).includes('qr_code'))
        return new Native({ formats: ['qr_code'] });
    } catch {
      // go on with zxing
    }
  }
  const [{ BarcodeDetector, prepareZXingModule }, { default: wasmUrl }] = await Promise.all([
    import('barcode-detector/ponyfill'),
    import('zxing-wasm/reader/zxing_reader.wasm?url'),
  ]);
  // The WASM from our own origin instead of the CDN (works offline, no third parties).
  prepareZXingModule({
    overrides: {
      locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path),
    },
  });
  return new BarcodeDetector({ formats: ['qr_code'] });
}

type TorchTrack = MediaStreamTrack;

/** The torch is not in the DOM types (yet); Chrome on Android reports it as a capability. */
function supportsTorch(track: MediaStreamTrack | undefined): boolean {
  const capabilities = track?.getCapabilities?.() as
    (MediaTrackCapabilities & { torch?: boolean }) | undefined;
  return Boolean(capabilities?.torch);
}

type Status = { state: 'starting' } | { state: 'scanning' } | { state: 'unavailable'; message: string };

export function ScanPage() {
  const t = useT();
  const navigate = useNavigate();
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<TorchTrack | null>(null);
  const [status, setStatus] = useState<Status>({ state: 'starting' });
  const [torch, setTorch] = useState<{ available: boolean; on: boolean }>({ available: false, on: false });
  const [foreign, setForeign] = useState<string | null>(null);
  const pausedRef = useRef(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: number | undefined;
    let cancelled = false;

    async function start() {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setStatus({
          state: 'unavailable',
          message: getT().scan.httpsOnly,
        });
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
          audio: false,
        });
      } catch (err) {
        const denied = err instanceof DOMException && err.name === 'NotAllowedError';
        setStatus({
          state: 'unavailable',
          message: denied ? getT().scan.denied : getT().scan.noCamera,
        });
        return;
      }
      if (cancelled) return stream.getTracks().forEach((t) => t.stop());

      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play().catch(() => undefined);

      const track = stream.getVideoTracks()[0] as TorchTrack | undefined;
      trackRef.current = track ?? null;
      setTorch({ available: supportsTorch(track), on: false });

      let detector: QrDetector;
      try {
        detector = await createDetector();
      } catch {
        setStatus({ state: 'unavailable', message: getT().scan.detectorFailed });
        return;
      }
      if (cancelled) return;
      setStatus({ state: 'scanning' });

      const tick = async () => {
        if (cancelled) return;
        if (!pausedRef.current && video.readyState >= 2) {
          try {
            const [code] = await detector.detect(video);
            if (code?.rawValue && !cancelled) {
              const target = parseScanText(code.rawValue);
              // Chrome refuses to vibrate before the first tap on the page and logs that as an error (the
              // scanner opened by its address, a code right in front of the camera).
              if (navigator.userActivation?.hasBeenActive ?? true) navigator.vibrate?.(30);
              if (target) {
                cancelled = true;
                void navigate(scanTargetPath(target));
                return;
              }
              pausedRef.current = true;
              setForeign(code.rawValue);
            }
          } catch {
            // a single frame failed: try again with the next one
          }
        }
        timer = window.setTimeout(() => void tick(), 200);
      };
      void tick();
    }

    void start();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [navigate]);

  async function toggleTorch() {
    const track = trackRef.current;
    if (!track) return;
    const on = !torch.on;
    try {
      await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
      setTorch({ available: true, on });
    } catch {
      setTorch({ available: false, on: false });
    }
  }

  return (
    <div>
      <title>{`${t.scan.title} · ${appName()}`}</title>
      <InventoryHeader subtitle={t.scan.subtitle} />
      <div className="grid items-start gap-4 px-3 pb-6 lg:grid-cols-[minmax(0,3fr)_minmax(18rem,2fr)] lg:gap-6 lg:px-6">
        <div className="space-y-4">
          <div className="relative aspect-square overflow-hidden rounded-[10px] bg-[#0e1110] sm:aspect-[4/3]">
            <video
              ref={videoRef}
              className={cn('size-full object-cover', status.state === 'unavailable' && 'hidden')}
              playsInline
              muted
            />
            {status.state === 'scanning' && (
              <div
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
                aria-hidden
              >
                <div className="size-3/5 rounded-3xl border-4 border-accent-400/90 shadow-[0_0_0_100vmax_rgba(0,0,0,0.35)]" />
              </div>
            )}
            {status.state === 'starting' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-stone-200">
                <LoaderCircle className="size-8 animate-spin" aria-hidden />
                {t.scan.starting}
              </div>
            )}
            {status.state === 'unavailable' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-stone-200">
                <CameraOff className="size-10" aria-hidden />
                <p>{status.message}</p>
              </div>
            )}
            {torch.available && (
              <button
                type="button"
                className="btn btn-icon absolute right-3 bottom-3 bg-black/50 text-white backdrop-blur"
                onClick={() => void toggleTorch()}
                aria-label={torch.on ? t.scan.torchOff : t.scan.torchOn}
                aria-pressed={torch.on}
              >
                {torch.on ? <FlashlightOff className="size-5" /> : <Flashlight className="size-5" />}
              </button>
            )}
          </div>

          {status.state === 'scanning' && !foreign && (
            <p className="muted flex items-center justify-center gap-2 text-sm" role="status">
              <ScanQrCode className="size-4" aria-hidden />
              {t.scan.hint}
            </p>
          )}
        </div>

        <div className="space-y-4">
          {foreign && (
            <div role="alert" className="card space-y-3 p-4">
              <p className="font-semibold">{t.scan.foreign}</p>
              <p className="muted text-sm break-all">{foreign}</p>
              <button
                type="button"
                className="btn btn-secondary w-full"
                onClick={() => {
                  setForeign(null);
                  pausedRef.current = false;
                }}
              >
                {t.scan.continue}
              </button>
            </div>
          )}

          <ManualEntry onOpen={(path) => void navigate(path)} />
        </div>
      </div>
    </div>
  );
}

function ManualEntry({ onOpen }: { onOpen: (path: string) => void }) {
  const t = useT();
  const [kind, setKind] = useState<'item' | 'location'>('item');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = Number(value.replace(/^#/, '').trim());
    if (!Number.isSafeInteger(id) || id <= 0) {
      setError(t.scan.numberRequired);
      return;
    }
    onOpen(`/${kind}/${id}`);
  }

  return (
    <form onSubmit={submit} className="card space-y-3 p-4" noValidate>
      <label htmlFor={inputId} className="flex items-center gap-2 font-semibold">
        <Hash className="size-5 text-accent-ink" aria-hidden />
        {t.scan.enterNumber}
      </label>
      <div
        role="radiogroup"
        aria-label={t.scan.kind}
        className="grid grid-cols-2 gap-0.5 rounded-[9px] bg-sunk p-[3px]"
      >
        {(['item', 'location'] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            onClick={() => setKind(k)}
            className={cn(
              'btn btn-sm min-h-12 rounded-[7px]',
              kind === k ? 'bg-surface text-ink shadow-[0_1px_0_var(--line-strong)]' : 'text-ink-2',
            )}
          >
            {k === 'item' ? t.scan.item : t.scan.location}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          id={inputId}
          className={cn('input flex-1', error && 'input-invalid')}
          inputMode="numeric"
          placeholder={t.scan.numberPlaceholder}
          autoComplete="off"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${inputId}-error` : undefined}
        />
        <button type="submit" className="btn btn-primary">
          {t.scan.open}
        </button>
      </div>
      {error && (
        <p id={`${inputId}-error`} className="field-error">
          {error}
        </p>
      )}
    </form>
  );
}
