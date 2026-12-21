// The slicing view (AP-61, variant A as the owner chose it): "Print now" on the STL of a request opens it full screen.
// Set up: the model on the plate with floating turn tools (axis, step, turn, lay on a face, auto-orient), a dock with
// the spool and the profile (sheets on the phone, a column on the desktop), "Slice". The bridge slices on the server
// (`POST /api/slicings`) and keeps going when the view is left; the view follows it live and resumes it when opened
// again. Check: the layer preview, time and grams, warnings (a spool that runs short only warns; "Other spool" slices
// again), and the way to the queue.
//
// Safety: the result is an ordinary job of the bridge's queue, ON HOLD. Nothing here releases or starts a print:
// releasing, its pre-flight and the plate's confirmation stay the queue's (components/printer/BridgeQueueView.tsx).
// Powering the printer on, the camera's plate check and waiting for the printer to boot belong to AP-62.

import { LoaderCircle, ServerOff, Settings } from 'lucide-react';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import type { StartSlicingBody } from '../../shared/bridgeSlicing';
import type { PlateType } from '../../shared/printer';
import { useSpoolWeights } from '../api/inventory/queries';
import { useJob } from '../api/queries';
import {
  useBridgeHealth,
  useBridgePlug,
  useBridgePrinter,
  useBridgePrinterLive,
  useBridgeQueueActions,
  useBridgeSettings,
  useBridgeSlots,
} from '../api/bridgeQueries';
import {
  useCancelSlicing,
  useRequestSlicings,
  useSlicing,
  useSlicingJobState,
  useSlicingPreview,
  useSlicingProfiles,
  useStartSlicing,
} from '../api/slicingQueries';
import { BottomSheet } from '../components/BottomSheet';
import { EmptyState } from '../components/EmptyState';
import { ViewerBoundary } from '../components/ModelPreview';
import { profileTexts, profileTextsOfName, ProfilePicker } from '../components/slicing/ProfilePicker';
import { NozzleInfo } from '../components/slicing/NozzleInfo';
import { PlatePicker } from '../components/slicing/PlatePicker';
import { SlicingHeader } from '../components/slicing/SlicingHeader';
import { SlicingCheck, SlicingFailed, SlicingProgress } from '../components/slicing/SlicingSheets';
import { SpoolPicker, SpoolSwatchRing } from '../components/slicing/SpoolPicker';
import { FacePanel, TurnTools } from '../components/slicing/TurnTools';
import { useT } from '../i18n';
import { appName } from '../lib/appConfig';
import { bridgeActionErrorMessage } from '../lib/bridgeQueue';
import { cn } from '../lib/cn';
import { formatBytes, formatClock, formatNumber } from '../lib/format';
import { parseStl, previewExtension } from '../lib/model';
import { printerPoweredOff } from '../lib/plug';
import {
  defaultProfile,
  defaultSpool,
  IDENTITY,
  isActiveSlicing,
  isSliceable,
  layOnFace,
  printerReadiness,
  quatOfRotation,
  rememberedProfileId,
  rememberProfile,
  rotationOf,
  slicingToResume,
  spoolOptions,
  spoolRunsShort,
  targetKey,
  turnModel,
  type Axis,
  type Quat,
  type SpoolOption,
} from '../lib/slicing';
import { faceCandidates, faceExtent, flatFaces, type FaceIndex } from '../lib/slicingFaces';
import { slotLabel, traySignature, withInventoryWeights } from '../lib/slots';
import { toast } from '../lib/toast';

const SlicingStage = lazy(() => import('../components/slicing/SlicingStage'));
const LayerPreview = lazy(() => import('../components/slicing/LayerPreview'));

const DESKTOP = '(min-width: 1024px)';

function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    media.addEventListener('change', update);
    update();
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}

/** The height of an element, kept up to date. */
function useHeight<T extends HTMLElement>(): [(node: T | null) => void, number] {
  const [height, setHeight] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((node: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!node) {
      setHeight(0);
      return;
    }
    const update = () => setHeight(node.offsetHeight);
    observer.current = new ResizeObserver(update);
    observer.current.observe(node);
    update();
  }, []);
  return [ref, height];
}

/** The clock for "time since the state began": a tick a second while something runs. */
function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  return now;
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="fixed inset-0 z-40 overflow-y-auto bg-ground px-4 pt-16">{children}</div>;
}

function Busy({ text }: { text: string }) {
  return (
    <div className="muted flex items-center justify-center gap-2 py-6 text-sm" role="status">
      <LoaderCircle className="size-5 animate-spin" aria-hidden />
      {text}
    </div>
  );
}

export function SlicingPage() {
  const t = useT();
  const s = t.slicing;
  const params = useParams();
  const requestId = Number(params.id);
  const fileId = Number(params.fileId);
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const namedSlicing = search.get('slicing');
  const desktop = useMedia(DESKTOP);

  const { data: job, isPending: jobPending } = useJob(requestId);
  const { settings, revision } = useBridgeSettings();
  useBridgePrinterLive(settings, revision);
  const health = useBridgeHealth(settings, revision);
  const canSlice = health.data?.slicing === true;
  const printer = useBridgePrinter(settings, revision);
  const plug = useBridgePlug(settings, revision);
  const slots = useBridgeSlots(settings, revision, traySignature(printer.data));
  const profiles = useSlicingProfiles(settings, revision, canSlice);
  const slicings = useRequestSlicings(settings, revision, requestId);
  const start = useStartSlicing(settings, revision);
  const cancel = useCancelSlicing(settings, revision);
  const { setPlateType } = useBridgeQueueActions(settings, revision);

  const file = job?.files.find((f) => f.id === fileId && !f.deleted_at) ?? null;
  const isStl = file !== null && previewExtension(file.filename) === 'stl';
  const requestUrl = `/admin/job/${requestId}`;

  // --- What the page cannot do: it shows that instead of the view, and loads nothing for it ---
  const blocker = (() => {
    if (!settings) return { icon: Settings, title: s.errors.noBridge, hint: null, link: true };
    if (!file) return { icon: ServerOff, title: s.errors.fileMissing, hint: null, link: false };
    if (!isStl) return { icon: ServerOff, title: s.errors.notStl, hint: null, link: false };
    if (health.data && !canSlice)
      return { icon: ServerOff, title: s.errors.cannotSlice, hint: s.errors.cannotSliceHint, link: false };
    // Without a known nozzle the bridge has no printer preset either: the set-up says so in the nozzle's row.
    if (profiles.data?.machine === null && profiles.data.nozzle?.known !== false)
      return { icon: ServerOff, title: s.profile.noMachine, hint: null, link: false };
    if (profiles.data && file.size > profiles.data.max_model_bytes) {
      return {
        icon: ServerOff,
        title: s.errors.tooLarge(formatBytes(profiles.data.max_model_bytes)),
        hint: null,
        link: false,
      };
    }
    return null;
  })();

  // --- The model: loaded once nothing blocks (the bridge can slice, the model fits), aborted when left ---
  const [positions, setPositions] = useState<Float32Array | null>(null);
  const [modelError, setModelError] = useState(false);
  const fileUrl = !blocker && canSlice && profiles.data && file ? file.url : null;
  useEffect(() => {
    if (!fileUrl) return;
    const controller = new AbortController();
    setPositions(null);
    setModelError(false);
    fetch(fileUrl, { credentials: 'same-origin', signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((buffer) => {
        const triangles = parseStl(buffer);
        if (triangles.length === 0) throw new Error('no triangles');
        if (!controller.signal.aborted) setPositions(triangles);
      })
      .catch(() => !controller.signal.aborted && setModelError(true));
    return () => controller.abort();
  }, [fileUrl]);

  // --- Set up ---
  const [turn, setTurn] = useState<Quat>(IDENTITY);
  const [axis, setAxis] = useState<Axis>('z');
  const [step, setStep] = useState(45);
  const [orient, setOrient] = useState(false);
  const [faceMode, setFaceMode] = useState(false);
  const [faces, setFaces] = useState<FaceIndex | null>(null);
  const [selectedFace, setSelectedFace] = useState<number | null>(null);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [spoolKey, setSpoolKey] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'spool' | 'profile' | 'reslice' | null>(null);
  const [profileDraft, setProfileDraft] = useState<string | null>(null);

  const profileList = profiles.data?.profiles;
  // The default when none is chosen, and also when the chosen one is not listed: the bridge lists the profiles of the
  // printer's nozzle, so one of an earlier slicing with another nozzle is gone.
  useEffect(() => {
    if (!profileList || profileList.length === 0) return;
    if (profileId === null || !profileList.some((p) => p.id === profileId)) {
      setProfileId(defaultProfile(profileList, rememberedProfileId())?.id ?? null);
    }
  }, [profileList, profileId]);
  // The grams left from the app's own inventory, as the printer view shows them (the bridge's copy may be older).
  const weights = useSpoolWeights(settings !== null);
  const options = useMemo(
    () => spoolOptions(withInventoryWeights(slots.data?.slots, weights)),
    [slots.data, weights],
  );
  useEffect(() => {
    if (spoolKey === null && options.length > 0) {
      setSpoolKey(defaultSpool(options, null, job?.color_hex)?.key ?? null);
    }
  }, [options, spoolKey, job?.color_hex]);
  const spool = options.find((o) => o.key === spoolKey) ?? null;
  const profile = profileList?.find((p) => p.id === profileId) ?? null;

  // The flat faces, found once the face mode is first opened (a large model takes a moment).
  useEffect(() => {
    if (!faceMode || faces || !positions) return;
    const timer = window.setTimeout(() => setFaces(flatFaces(positions)), 30);
    return () => window.clearTimeout(timer);
  }, [faceMode, faces, positions]);
  useEffect(() => setFaces(null), [positions]);

  // --- The slicing ---
  const [slicingId, setSlicingId] = useState<string | null>(namedSlicing);
  /** Back in the set-up after a result (or a failure): the result's job is replaced by the next slicing. */
  const [editing, setEditing] = useState(false);
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || !slicings.data) return;
    resumed.current = true;
    const resume = slicingToResume(slicings.data.slicings, fileId, namedSlicing);
    setSlicingId(resume?.id ?? null);
    if (!resume && namedSlicing) setSearch({}, { replace: true });
  }, [slicings.data, fileId, namedSlicing, setSearch]);
  const initial = slicings.data?.slicings.find((x) => x.id === slicingId);
  const current = useSlicing(settings, revision, slicingId, initial);
  const slicing = current.data && current.data.file_id === fileId ? current.data : null;
  const status = slicing?.status ?? null;

  // A slicing that is shown takes its settings into the set-up (after a reload, "back to set up", another spool).
  const adopted = useRef<string | null>(null);
  useEffect(() => {
    if (!slicing || adopted.current === slicing.id) return;
    adopted.current = slicing.id;
    setTurn(quatOfRotation(slicing.rotate));
    setOrient(slicing.orient);
    setProfileId(slicing.profile.id);
    if (slicing.target) setSpoolKey(targetKey(slicing.target));
  }, [slicing]);

  const phase: 'setup' | 'progress' | 'failed' | 'check' =
    !slicing || editing || status === 'cancelled'
      ? 'setup'
      : isActiveSlicing(slicing.status)
        ? 'progress'
        : status === 'failed'
          ? 'failed'
          : status === 'done'
            ? 'check'
            : 'setup';
  const now = useNow(phase === 'progress');

  const preview = useSlicingPreview(
    settings,
    revision,
    slicing?.id ?? null,
    phase === 'check' && slicing?.result?.preview === true,
  );

  const jobState = useSlicingJobState(
    settings,
    revision,
    phase === 'check' ? (slicing?.job_id ?? null) : null,
  );

  // --- Layout: the free part of the 3D view ---
  const [headerRef, headerHeight] = useHeight<HTMLElement>();
  const [sheetRef, sheetHeight] = useHeight<HTMLElement>();
  const [toolsRef, toolsHeight] = useHeight<HTMLDivElement>();
  // On the phone the face panel takes the place of the dock: the model keeps room to be tapped.
  const sheetHidden = !desktop && phase === 'setup' && faceMode;
  const floatingBottom = desktop ? 24 : sheetHidden ? 16 : sheetHeight + 12;
  const stageInsets = useMemo(
    () => ({
      top: headerHeight + 8,
      bottom: phase === 'setup' ? floatingBottom + toolsHeight + 8 : desktop ? 16 : sheetHeight + 8,
    }),
    [headerHeight, phase, floatingBottom, toolsHeight, desktop, sheetHeight],
  );
  const previewInsets = useMemo(
    () => ({ top: headerHeight, bottom: desktop ? 8 : sheetHeight }),
    [headerHeight, desktop, sheetHeight],
  );

  // --- Actions ---
  const startSlicing = (overrides: { target?: SpoolOption } = {}) => {
    const target = overrides.target ?? spool;
    if (!profile || !target) return;
    const body: StartSlicingBody = {
      request_id: requestId,
      file_id: fileId,
      profile_id: profile.id,
      target: target.target,
      ...(orient ? { orient: true } : { rotate: rotationOf(turn) }),
    };
    start.mutate(
      { body, replaceJob: slicing?.job_id ?? null },
      {
        onSuccess: (next) => {
          rememberProfile(profile.id);
          setEditing(false);
          setFaceMode(false);
          adopted.current = next.id;
          setSlicingId(next.id);
          setSearch({ slicing: next.id }, { replace: true });
        },
        onError: (error) => toast.error(bridgeActionErrorMessage(error, t, window.location.origin)),
      },
    );
  };

  const cancelSlicing = () => {
    if (!slicing) return;
    cancel.mutate(slicing.id, {
      onSuccess: () => {
        toast.success(s.progress.cancelled);
        setEditing(true);
      },
      onError: (error) => toast.error(bridgeActionErrorMessage(error, t, window.location.origin)),
    });
  };

  const turnBy = (degrees: number) => {
    setOrient(false);
    setTurn((q) => turnModel(q, axis, degrees));
  };

  const candidates = useMemo(() => {
    if (!faces || !positions) return [];
    return faceCandidates(faces, turn).map((index) => {
      const [w, h] = faceExtent(positions, faces.faces[index]!, turn);
      return { index, size: faceSizeText(w, h) };
    });
  }, [faces, positions, turn]);
  const chosenSize = useMemo(() => {
    if (selectedFace === null || !faces || !positions) return null;
    const face = faces.faces[selectedFace];
    if (!face) return null;
    const [w, h] = faceExtent(positions, face, turn);
    return faceSizeText(w, h);
  }, [selectedFace, faces, positions, turn]);

  const layDown = () => {
    const face = selectedFace !== null ? faces?.faces[selectedFace] : undefined;
    if (!face) return;
    setOrient(false);
    setTurn((q) => layOnFace(q, face.normal));
    setSelectedFace(null);
    setFaceMode(false);
  };

  // --- Leaving: back to the set-up from a result, else to the request ---
  const back = () => {
    if (phase === 'check' || phase === 'failed') setEditing(true);
    else void navigate(requestUrl);
  };

  if (jobPending)
    return (
      <Centered>
        <Busy text={t.common.loading} />
      </Centered>
    );
  if (blocker) {
    return (
      <Centered>
        <button
          type="button"
          className="btn btn-ghost -ml-3 px-3 font-semibold"
          onClick={() => void navigate(requestUrl)}
        >
          ← {s.backToRequest}
        </button>
        <EmptyState
          icon={blocker.icon}
          title={blocker.title}
          action={
            blocker.link ? (
              <Link to="/more" className="btn btn-secondary">
                {s.errors.setUp}
              </Link>
            ) : undefined
          }
        >
          {blocker.hint}
        </EmptyState>
      </Centered>
    );
  }

  const poweredOff = printer.data ? printerPoweredOff(plug.data, printer.data.connection.reachable) : false;
  const readiness = printerReadiness(printer.data, poweredOff);
  const amsLine = slots.data
    ? slots.data.fresh === false && slots.data.stale_since
      ? s.printer.amsAsOf(formatClock(slots.data.stale_since))
      : s.printer.amsCurrent
    : null;
  const staleNote =
    slots.data?.fresh === false && slots.data.stale_since
      ? `${s.spool.asOf(formatClock(slots.data.stale_since))} · ${s.spool.current}`
      : null;
  const resultTarget = slicing?.target ?? null;
  const resultSpool = resultTarget ? (options.find((o) => o.key === targetKey(resultTarget)) ?? null) : null;
  // A slicing through the app has no slot: the pre-flight of the release picks one by material and colour.
  const resultSpoolLabel = !slicing
    ? null
    : !resultTarget
      ? (slicing.filament?.material ?? s.spool.external)
      : resultTarget.kind === 'external'
        ? s.spool.external
        : slotLabel({ ams_id: resultTarget.unit, tray_id: resultTarget.slot }, t);
  const resultProfile = slicing ? profileList?.find((p) => p.id === slicing.profile.id) : undefined;
  const resultProfileTexts = resultProfile
    ? profileTexts(resultProfile, t)
    : slicing
      ? profileTextsOfName(slicing.profile, t)
      : null;

  const profileView = profile ? profileTexts(profile, t) : null;
  // The printer's nozzle, for which the bridge lists the profiles; an older bridge does not say.
  const nozzle = profiles.data?.nozzle ?? null;
  const spoolTitle = spool
    ? [spool.external ? s.spool.external : slotLabel(spool.slot, t), spool.name].filter(Boolean).join(' · ')
    : s.spool.none;
  const short = phase === 'check' ? spoolRunsShort(slicing?.result?.filament_grams, resultSpool) : null;
  // The bridge slices for the plate on the bed and refuses while none is set.
  const plateType = printer.data?.plate.type ?? null;
  const changePlate = (type: PlateType) =>
    setPlateType.mutate(type, {
      onError: (error) => toast.error(bridgeActionErrorMessage(error, t, window.location.origin)),
    });
  const sliceDisabled =
    !profile || !spool || !isSliceable(spool) || !positions || !plateType || start.isPending;

  const sliceButton = (
    <button
      type="button"
      className="btn btn-primary w-full"
      disabled={sliceDisabled}
      onClick={() => startSlicing()}
    >
      {start.isPending && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
      {s.slice}
    </button>
  );

  const dock = (
    <div className="card divide-y divide-line overflow-hidden">
      <button
        type="button"
        className="flex min-h-[72px] w-full items-center gap-3 px-4 py-2 text-left hover:bg-raised"
        onClick={() => setSheet('spool')}
      >
        <SpoolSwatchRing color={spool?.colorHex ?? null} className="size-10" />
        <span className="min-w-0 flex-1">
          <span className="lbl block">{s.spool.title}</span>
          <span className="block truncate text-[17px] font-semibold">{spoolTitle}</span>
          {spool?.grams != null && (
            <span className="figure muted block text-xs">
              {t.slots.grams(formatNumber(Math.round(spool.grams)))}
            </span>
          )}
        </span>
        <span aria-hidden className="muted text-lg">
          ›
        </span>
      </button>
      <button
        type="button"
        className="flex min-h-[72px] w-full items-center gap-3 px-4 py-2 text-left hover:bg-raised"
        onClick={() => {
          setProfileDraft(profileId);
          setSheet('profile');
        }}
      >
        <span className="min-w-0 flex-1">
          <span className="lbl block">{s.profile.title}</span>
          <span className="block truncate text-[17px] font-semibold">
            {profileView?.title ?? s.profile.none}
          </span>
          {profileView && <span className="muted block truncate text-xs">{profileView.supports}</span>}
          {/* OrcaSlicer's name only for an own profile: a server preset's title says the same. */}
          {profileView?.base && (
            <span className="figure muted block truncate text-[11px]">{profileView.base}</span>
          )}
        </span>
        <span aria-hidden className="muted text-lg">
          ›
        </span>
      </button>
      {nozzle && <NozzleInfo nozzle={nozzle} row />}
      {printer.data && (
        <PlatePicker value={plateType} pending={setPlateType.isPending} onChange={changePlate} row />
      )}
    </div>
  );

  const setupPanel = desktop ? (
    <div className="flex min-h-full flex-col">
      <div className="flex-1 space-y-6 p-5">
        <section className="space-y-3">
          <h2 className="section-title">{s.spool.title}</h2>
          <SpoolPicker
            options={options}
            selected={spoolKey}
            onSelect={(o) => setSpoolKey(o.key)}
            staleNote={staleNote}
          />
        </section>
        <section className="space-y-3 border-t border-line pt-5">
          <h2 className="section-title">{s.profile.title}</h2>
          {profileList ? (
            <ProfilePicker profiles={profileList} value={profileId} onChange={setProfileId} />
          ) : (
            <Busy text={t.common.loading} />
          )}
        </section>
        {nozzle && (
          <section className="border-t border-line pt-5">
            <NozzleInfo nozzle={nozzle} />
          </section>
        )}
        {printer.data && (
          <section className="border-t border-line pt-5">
            <PlatePicker value={plateType} pending={setPlateType.isPending} onChange={changePlate} />
          </section>
        )}
      </div>
      <div className="sticky bottom-0 border-t border-line bg-surface p-5">{sliceButton}</div>
    </div>
  ) : (
    <div className="space-y-3">
      {dock}
      {sliceButton}
    </div>
  );

  const panelContent =
    phase === 'setup' ? (
      setupPanel
    ) : (
      <div className={desktop ? 'p-5' : ''}>
        {phase === 'progress' && slicing && (
          <SlicingProgress
            slicing={slicing}
            now={now}
            onCancel={cancelSlicing}
            cancelling={cancel.isPending}
          />
        )}
        {phase === 'failed' && slicing && <SlicingFailed slicing={slicing} onBack={() => setEditing(true)} />}
        {phase === 'check' && slicing && (
          <SlicingCheck
            slicing={slicing}
            spool={resultSpool}
            spoolLabel={resultSpoolLabel}
            profileTitle={resultProfileTexts?.title ?? ''}
            profileSupports={resultProfileTexts?.supports ?? null}
            short={short}
            mock={profiles.data?.mock === true}
            jobState={jobState.data}
            onOtherSpool={() => setSheet('reslice')}
          />
        )}
      </div>
    );

  const stageFallback = (
    <div className="muted absolute inset-0 flex items-center justify-center gap-2 text-sm">
      <LoaderCircle className="size-5 animate-spin" aria-hidden />
      {s.stage.loading}
    </div>
  );

  const showPreview = phase === 'check' && slicing?.result?.preview === true;

  return (
    <div className="fixed inset-0 z-40 overflow-hidden bg-ground text-ink">
      <title>{`${s.title} · ${job?.title ?? ''} · ${appName()}`}</title>
      <div className="absolute inset-0 lg:right-[440px]">
        {showPreview ? (
          preview.data ? (
            <ViewerBoundary
              key={slicing.id}
              fallback={<p className="muted p-8 text-center text-sm">{s.check.previewFailed}</p>}
            >
              <Suspense fallback={stageFallback}>
                <LayerPreview file={preview.data} insets={previewInsets} />
              </Suspense>
            </ViewerBoundary>
          ) : preview.isError ? (
            <p className="muted absolute inset-x-6 text-center text-sm" style={{ top: headerHeight + 40 }}>
              {s.check.previewFailed}
            </p>
          ) : (
            <div className="muted absolute inset-0 flex items-center justify-center gap-2 text-sm">
              <LoaderCircle className="size-5 animate-spin" aria-hidden />
              {s.check.loadingPreview}
            </div>
          )
        ) : modelError ? (
          <p className="absolute inset-x-6 text-center text-sm text-bad" style={{ top: headerHeight + 40 }}>
            {s.stage.failed}
          </p>
        ) : positions ? (
          <ViewerBoundary
            key={fileId}
            fallback={<p className="muted p-8 text-center text-sm">{t.files.viewerFailed}</p>}
          >
            <Suspense fallback={stageFallback}>
              <SlicingStage
                positions={positions}
                color={(phase === 'setup' ? spool : resultSpool)?.colorHex?.slice(0, 7) ?? null}
                turn={turn}
                axis={phase === 'setup' && !orient ? axis : null}
                faceMode={phase === 'setup' && faceMode}
                faces={faces}
                selectedFace={selectedFace}
                onPickTriangle={(triangle) => {
                  const index = faces?.faceOfTriangle[triangle] ?? -1;
                  if (index >= 0) setSelectedFace(index);
                }}
                dim={phase === 'progress'}
                insets={stageInsets}
              />
            </Suspense>
          </ViewerBoundary>
        ) : (
          stageFallback
        )}

        <SlicingHeader
          ref={headerRef}
          step={phase === 'check' ? 'check' : 'setup'}
          backLabel={phase === 'check' || phase === 'failed' ? s.backToSetup : s.backToRequest}
          onBack={back}
          facts={[job?.title ?? '', job?.user_name ?? ''].filter(Boolean)}
          filename={file?.filename ?? ''}
          printer={readiness}
          ams={amsLine}
        />
        {phase === 'check' && !showPreview && (
          <p className="muted absolute inset-x-4 text-sm" style={{ top: headerHeight + 8 }}>
            {s.check.noPreview}
          </p>
        )}

        {phase === 'setup' && positions && (
          <div
            ref={toolsRef}
            className="pointer-events-none absolute inset-x-4 lg:left-1/2 lg:w-[560px] lg:-translate-x-1/2"
            style={{ bottom: floatingBottom }}
          >
            {faceMode ? (
              <FacePanel
                chosen={chosenSize}
                candidates={candidates}
                finding={faces === null}
                selected={selectedFace}
                onCandidate={setSelectedFace}
                onCancel={() => {
                  setFaceMode(false);
                  setSelectedFace(null);
                }}
                onLayDown={layDown}
              />
            ) : (
              <TurnTools
                axis={axis}
                step={step}
                orient={orient}
                onAxis={setAxis}
                onStep={setStep}
                onTurn={turnBy}
                onFace={() => setFaceMode(true)}
                onAuto={() => setOrient((on) => !on)}
              />
            )}
          </div>
        )}
      </div>

      {!sheetHidden && (
        <section
          ref={sheetRef}
          className={cn(
            'absolute inset-x-0 bottom-0 z-20 max-h-[70dvh] overflow-y-auto rounded-t-[12px] border-t border-line bg-surface px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]',
            'lg:inset-y-0 lg:right-0 lg:left-auto lg:max-h-none lg:w-[440px] lg:rounded-none lg:border-t-0 lg:border-l lg:p-0',
          )}
        >
          {!desktop && <div aria-hidden className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-line-strong" />}
          {panelContent}
        </section>
      )}

      <BottomSheet
        open={sheet === 'spool' || sheet === 'reslice'}
        onClose={() => setSheet(null)}
        title={s.spool.title}
        description={staleNote ?? undefined}
      >
        <SpoolPicker
          options={options}
          selected={sheet === 'reslice' ? (resultSpool?.key ?? null) : spoolKey}
          staleNote={null}
          onSelect={(option) => {
            setSpoolKey(option.key);
            if (sheet === 'reslice' && option.key !== resultSpool?.key) startSlicing({ target: option });
            setSheet(null);
          }}
        />
      </BottomSheet>

      <BottomSheet
        open={sheet === 'profile'}
        onClose={() => setSheet(null)}
        title={s.profile.title}
        footer={
          <button
            type="button"
            className="btn btn-primary flex-1"
            disabled={!profileDraft}
            onClick={() => {
              setProfileId(profileDraft);
              setSheet(null);
            }}
          >
            {s.profile.apply}
          </button>
        }
      >
        {profileList ? (
          <ProfilePicker profiles={profileList} value={profileDraft} onChange={setProfileDraft} />
        ) : (
          <Busy text={t.common.loading} />
        )}
      </BottomSheet>
    </div>
  );
}

/** "30 × 75 mm". */
function faceSizeText(w: number, h: number): string {
  return `${formatNumber(Math.round(w * 10) / 10)} × ${formatNumber(Math.round(h * 10) / 10)} mm`;
}
