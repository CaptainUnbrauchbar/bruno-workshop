// 3D preview in the bottom sheet. Loads three.js only when it opens (a chunk of its own) and the model from the
// URL (uploaded) or directly from the file (not uploaded yet). A 3MF project is read by the reader of the slicing pages
// in its worker (lib/project), so that no file holds up the page, and shown plate by plate; one it refuses says so in
// a line. A viewer that fails (its chunk did not load on a weak signal, or it threw) shows a line in the sheet instead
// of taking the whole page down to the routes' error page.

import { Box, LoaderCircle } from 'lucide-react';
import { Component, Suspense, lazy, useEffect, useState, type ReactNode } from 'react';
import type { ModelStats } from '../api/client';
import { useT } from '../i18n';
import { formatSize, formatVolume } from '../lib/format';
import { previewExtension } from '../lib/model';
import type { OpenProject } from '../lib/project';
import { BottomSheet } from './BottomSheet';
import type { ViewerModel } from './ModelViewer';
import { ProjectPlates } from './slicing/ProjectPlates';
import { hasCutOut } from './slicing/ProjectSetup';

// React keeps a lazy component's failed import for good: after a failure the next preview gets a fresh one.
const lazyViewer = () =>
  lazy(() =>
    import('./ModelViewer').catch((error: unknown) => {
      viewer = lazyViewer();
      throw error;
    }),
  );
let viewer = lazyViewer();

export type ModelSource = { url: string } | { blob: Blob };

interface ModelPreviewSheetProps {
  open: boolean;
  onClose: () => void;
  name: string;
  source: ModelSource | null;
  color?: string | null;
  /** Values known already (from the upload), until the file itself is measured. Not used for a 3MF: older versions of
   * the app counted cut-outs, and measured several plates as one. */
  stats?: ModelStats | null;
  footer?: React.ReactNode;
}

/** Catches what the viewer throws, its chunk that did not load included; a new key (another model) tries again. */
export class ViewerBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: unknown) {
    console.warn('3D preview failed', error);
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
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
  const t = useT();
  const [model, setModel] = useState<ViewerModel | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Nothing went wrong, but there is nothing to see: why. */
  const [notShown, setNotShown] = useState<string | null>(null);
  const [computed, setComputed] = useState<ModelStats | null>(null);
  const [opened, setOpened] = useState<OpenProject | null>(null);
  const [plate, setPlate] = useState<number | null>(null);
  const ext = previewExtension(name);

  useEffect(() => {
    if (!open || !source || !ext) return;
    const closed = new AbortController();
    const { signal } = closed;
    setModel(null);
    setError(null);
    setNotShown(null);
    setComputed(null);
    setOpened(null);
    const load = async (): Promise<ArrayBuffer> => {
      if ('blob' in source) return source.blob.arrayBuffer();
      const res = await fetch(source.url, { credentials: 'same-origin', signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.arrayBuffer();
    };
    const show = async () => {
      const buffer = await load();
      if (signal.aborted) return;
      if (ext !== '3mf') return setModel({ buffer, ext });
      const { openProject, ProjectError } = await import('../lib/project');
      if (signal.aborted) return;
      try {
        // Its worker ends with the sheet.
        const project = await openProject(buffer, { signal });
        if (signal.aborted) return;
        setPlate(project.project.plates[0]?.number ?? null);
        setOpened(project);
      } catch (reason) {
        if (signal.aborted) return;
        if (!(reason instanceof ProjectError)) throw reason;
        console.warn('Project not readable:', reason.message);
        setNotShown(reason.problem === 'project_sliced' ? t.files.modelSliced : t.files.modelUnreadable);
      }
    };
    show().catch(() => !signal.aborted && setError(t.files.modelLoadFailed));
    return () => closed.abort();
  }, [open, source, ext, t]);

  // The plate that is looked at.
  useEffect(() => {
    if (!opened || plate === null) return;
    let left = false;
    setModel(null);
    setNotShown(null);
    setComputed(null);
    const show = async () => {
      const stage = await opened.draw(plate);
      const stats = await opened.measure(plate);
      if (left) return;
      setComputed(stats);
      if (stage) setModel({ stage, filaments: opened.project.filaments });
      else setNotShown(t.files.modelTooLarge);
    };
    show().catch((reason: unknown) => {
      if (left) return;
      console.warn('Plate not drawn:', reason);
      setNotShown(t.files.modelUnreadable);
    });
    return () => {
      left = true;
    };
  }, [opened, plate, t]);

  const shown = computed ?? (ext === '3mf' ? null : stats);
  const cutOut = model !== null && 'stage' in model && hasCutOut(model.stage);
  // What a cut-out takes away is not known without the slicer.
  const volume =
    shown &&
    (cutOut
      ? t.files.atMost(formatVolume(shown.volumeCm3))
      : `${formatVolume(shown.volumeCm3)} (${t.files.solid})`);
  const ModelViewer = viewer;

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={name}
      description={
        shown ? (
          <span>{[shown.sizeMm && formatSize(shown.sizeMm), volume].filter(Boolean).join(' · ')}</span>
        ) : ext && !error && !notShown ? (
          t.files.rotateHint
        ) : null
      }
      footer={footer}
    >
      {!ext || notShown ? (
        <p className="muted flex items-center gap-2 py-6 text-sm">
          <Box className="size-5 shrink-0" aria-hidden />
          {notShown ?? t.files.noPreview}
        </p>
      ) : error ? (
        <p className="py-6 text-sm text-bad">{error}</p>
      ) : !model ? (
        <Loading text={t.files.loadingModel} />
      ) : (
        <ViewerBoundary
          key={`${name}:${String(open)}`}
          fallback={<p className="py-6 text-sm text-bad">{t.files.viewerFailed}</p>}
        >
          <Suspense fallback={<Loading text={t.files.loadingViewer} />}>
            <ModelViewer model={model} color={color} onStats={setComputed} />
          </Suspense>
        </ViewerBoundary>
      )}
      {opened && opened.project.plates.length > 1 && (
        <div className="mt-3">
          <ProjectPlates project={opened.project} value={plate} onChange={setPlate} strip />
        </div>
      )}
    </BottomSheet>
  );
}
