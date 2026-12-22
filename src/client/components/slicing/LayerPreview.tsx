// The layer preview of a sliced print (check step of the slicing view, AP-61), loaded only through React.lazy with
// three.js: the print on the plate, filling the view behind the page's header and sheet; turn it with one finger,
// zoom with two. The slider shows layers 1 … n: the layers above are hidden, the current one is drawn at its real
// line width, the ones below are dimmed; at the top the whole print shows. The chips hide or show walls, infill and
// supports. A print of several filaments shows their colours, any other the kinds of its lines.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { createView3d, addBed, type View3d, type ViewInsets } from '../../lib/bed3d';
import { BLP_GROUPS, clampLayer, featureMask, layerTopMm, type BlpFile, type BlpGroup } from '../../lib/blp';
import { addPreview, type PreviewObjects } from '../../lib/blpScene';
import { LayerPreviewControls } from './LayerPreviewControls';

export interface LayerPreviewProps {
  file: BlpFile;
  /** Pixels of the view covered by the page's header (top) and sheet (bottom). */
  insets: ViewInsets;
}

/** The height the chips take above the picture and the readout below it. */
const CHIPS_PX = 56;
const READOUT_PX = 64;

export default function LayerPreview({ file, insets }: LayerPreviewProps) {
  const t = useT();
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<View3d | null>(null);
  const previewRef = useRef<PreviewObjects | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [groups, setGroups] = useState<readonly BlpGroup[]>([]);
  const [byFilament, setByFilament] = useState(false);
  const [shown, setShown] = useState<ReadonlySet<BlpGroup>>(() => new Set(BLP_GROUPS));
  const count = file.header.layer_count;
  const [layer, setLayer] = useState(() => clampLayer(file.header, count));
  const mask = useMemo(() => featureMask(shown), [shown]);
  const viewInsets = useMemo(
    () => ({ top: insets.top + CHIPS_PX, bottom: insets.bottom + READOUT_PX }),
    [insets.top, insets.bottom],
  );
  const insetsRef = useRef(viewInsets);
  insetsRef.current = viewInsets;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let view: View3d;
    try {
      view = createView3d(container, insetsRef.current);
    } catch {
      setError(t.slicing.preview.noWebgl);
      return;
    }
    const removeBed = addBed(view.scene);
    let preview: PreviewObjects;
    try {
      preview = addPreview(view.scene, file);
    } catch (err) {
      console.warn('Preview not readable', err);
      setError(t.slicing.preview.unreadable);
      removeBed();
      view.dispose();
      return;
    }
    viewRef.current = view;
    previewRef.current = preview;
    setGroups(preview.groups);
    setByFilament(preview.byFilament);
    view.frame(preview.centre, preview.radius);
    return () => {
      viewRef.current = null;
      previewRef.current = null;
      preview.dispose();
      removeBed();
      view.dispose();
    };
    // The texts only matter for an error; a new language must not rebuild the scene.
  }, [file]);

  useEffect(() => {
    previewRef.current?.update(layer, mask);
    viewRef.current?.invalidate();
  }, [layer, mask, groups]);

  useEffect(() => {
    viewRef.current?.setInsets(viewInsets);
  }, [viewInsets]);

  const toggle = (group: BlpGroup) =>
    setShown((current) => {
      const next = new Set(current);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });

  return (
    <div className="absolute inset-0">
      <div ref={containerRef} className="absolute inset-0" role="img" aria-label={t.slicing.preview.label} />
      {error ? (
        <p
          className="muted absolute inset-x-6 text-center text-sm"
          style={{ top: insets.top + CHIPS_PX + 40 }}
        >
          {error}
        </p>
      ) : (
        <div className="pointer-events-none absolute inset-0">
          <LayerPreviewControls
            groups={groups}
            colored={!byFilament}
            shown={shown}
            onToggle={toggle}
            layer={layer}
            count={count}
            zMm={layerTopMm(file.header, layer - 1)}
            onLayer={(value) => setLayer(clampLayer(file.header, value))}
            top={insets.top}
            bottom={insets.bottom}
          />
        </div>
      )}
    </div>
  );
}
