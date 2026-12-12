// 3D-Vorschau im Bottom-Sheet. Lädt three.js erst beim Öffnen (eigener Chunk) und das Modell aus der URL
// (hochgeladen) oder direkt aus der Datei (noch nicht hochgeladen).

import { Box, LoaderCircle } from 'lucide-react';
import { Suspense, lazy, useEffect, useState } from 'react';
import { formatSize, formatVolume, previewExtension, type MeshStats } from '../lib/model';
import { BottomSheet } from './BottomSheet';

const ModelViewer = lazy(() => import('./ModelViewer'));

export type ModelSource = { url: string } | { blob: Blob };

interface ModelPreviewSheetProps {
  open: boolean;
  onClose: () => void;
  name: string;
  source: ModelSource | null;
  color?: string | null;
  /** Schon bekannte Werte (vom Upload), sonst rechnet der Viewer selbst. */
  stats?: Pick<MeshStats, 'volumeCm3' | 'sizeMm'> | null;
  footer?: React.ReactNode;
}

function Loading({ text }: { text: string }) {
  return (
    <div className="muted flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-2xl bg-stone-100 sm:aspect-[4/3] dark:bg-stone-800">
      <LoaderCircle className="size-8 animate-spin" aria-hidden />
      <span className="text-sm">{text}</span>
    </div>
  );
}

export function ModelPreviewSheet({
  open,
  onClose,
  name,
  source,
  color,
  stats,
  footer,
}: ModelPreviewSheetProps) {
  const [buffer, setBuffer] = useState<ArrayBuffer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [computed, setComputed] = useState<MeshStats | null>(null);
  const ext = previewExtension(name);

  useEffect(() => {
    if (!open || !source) return;
    let cancelled = false;
    setBuffer(null);
    setError(null);
    setComputed(null);
    const load =
      'url' in source
        ? fetch(source.url, { credentials: 'same-origin' }).then((res) => {
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.arrayBuffer();
          })
        : source.blob.arrayBuffer();
    load
      .then((data) => !cancelled && setBuffer(data))
      .catch(() => !cancelled && setError('Das Modell ließ sich nicht laden.'));
    return () => {
      cancelled = true;
    };
  }, [open, source]);

  const shown = stats ?? computed;

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={name}
      description={
        shown ? (
          <span>
            {formatSize(shown.sizeMm)} · {formatVolume(shown.volumeCm3)} (massiv)
          </span>
        ) : (
          'Mit einem Finger drehen, mit zwei zoomen'
        )
      }
      footer={footer}
    >
      {!ext ? (
        <p className="muted flex items-center gap-2 py-6 text-sm">
          <Box className="size-5" aria-hidden />
          Für dieses Format gibt es keine Vorschau.
        </p>
      ) : error ? (
        <p className="py-6 text-sm text-red-700 dark:text-red-400">{error}</p>
      ) : !buffer ? (
        <Loading text="Lade Modell …" />
      ) : (
        <Suspense fallback={<Loading text="Lade 3D-Ansicht …" />}>
          <ModelViewer buffer={buffer} ext={ext} color={color} onStats={setComputed} />
        </Suspense>
      )}
    </BottomSheet>
  );
}
