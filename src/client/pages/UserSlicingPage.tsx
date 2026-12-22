// Slicing one's own request (slicing for users; `slicing.own`): "Slice" on the STL of one's waiting 3D request opens
// the model full screen, as the admin's slicing view does: turn it, lay it on a face or let OrcaSlicer orient it,
// choose the filament (a spool of the workshop or a material) and a profile of the server, "Slice". The bridge slices
// on the server through the app (`/api/slicing/*`); the page follows it every 2 s and resumes it when opened again,
// a push says when it ended. Check: the layer preview, time, grams, the filament's cost (an estimate).
//
// Safety: the result is a job of the bridge's queue ON HOLD. Nothing here prints: an admin releases it.

import { LoaderCircle, ServerOff } from 'lucide-react';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import type { SlicingProfile } from '../../shared/bridgeSlicing';
import type { Spool } from '../../shared/schemas';
import {
  isOpenSlicing,
  SLICED_BY_ADMIN,
  type SlicingCatalog,
  type SlicingFilamentChoice,
  type UserSlicing,
} from '../../shared/userSlicing';
import { ApiError, errorMessage } from '../api/client';
import { useCurrentUser, useFilaments, useJob } from '../api/queries';
import {
  useCancelUserSlicing,
  useDiscardUserSlicing,
  useSlicingCatalog,
  useStartUserSlicing,
  useUserSlicing,
  useUserSlicingPreview,
  useUserSlicings,
} from '../api/userSlicing';
import { BottomSheet } from '../components/BottomSheet';
import { EmptyState } from '../components/EmptyState';
import { ViewerBoundary } from '../components/ModelPreview';
import {
  choiceColor,
  choiceLabel,
  FilamentPicker,
  PLAIN_MATERIALS,
} from '../components/slicing/FilamentPicker';
import { NozzleInfo } from '../components/slicing/NozzleInfo';
import { profileTexts, profileTextsOfName, ProfilePicker } from '../components/slicing/ProfilePicker';
import { SlicingHeader } from '../components/slicing/SlicingHeader';
import { SlicingFailed } from '../components/slicing/SlicingSheets';
import { SpoolSwatchRing } from '../components/slicing/SpoolPicker';
import { FacePanel, TurnTools } from '../components/slicing/TurnTools';
import { UserSlicingCheck, UserSlicingProgress } from '../components/slicing/UserSlicingSheets';
import {
  Busy,
  Centered,
  DESKTOP,
  faceSizeText,
  useHeight,
  useMedia,
  useNow,
} from '../components/slicing/view';
import { useT } from '../i18n';
import { appName } from '../lib/appConfig';
import { cn } from '../lib/cn';
import { formatBytes } from '../lib/format';
import { parseStl, previewExtension } from '../lib/model';
import {
  defaultProfile,
  IDENTITY,
  layOnFace,
  quatOfRotation,
  rememberedProfileId,
  rememberProfile,
  rotationOf,
  turnModel,
  type Axis,
  type Quat,
} from '../lib/slicing';
import { faceCandidates, faceExtent, flatFaces, type FaceIndex } from '../lib/slicingFaces';
import { toast } from '../lib/toast';

const SlicingStage = lazy(() => import('../components/slicing/SlicingStage'));
const LayerPreview = lazy(() => import('../components/slicing/LayerPreview'));

/** The catalog's profiles in the shape the profile picker takes (the server's presets only). */
export function catalogProfiles(catalog: SlicingCatalog | undefined): SlicingProfile[] | undefined {
  return catalog?.profiles.map((p) => ({
    id: p.id,
    name: p.name,
    source: 'server',
    layer_height_mm: p.layer_height_mm,
    supports: p.supports,
    support_type: null,
    inherits: null,
    tree_supports: p.tree_supports,
    variant: p.variant,
  }));
}

/** The filament to start from: the request's spool, else a spool of its material, else the material itself. */
export function defaultChoice(
  spools: readonly Spool[],
  request: { spool_id: number | null; material: string | null; color_hex: string | null },
): SlicingFilamentChoice | null {
  const own = spools.find((s) => s.id === request.spool_id);
  if (own) return { kind: 'spool', spool_id: own.id };
  const material = request.material?.trim().toLowerCase();
  // A spool of the material, and of the colour when the request names one.
  const colour = request.color_hex?.toUpperCase() ?? null;
  const same = material
    ? spools.find(
        (s) =>
          s.material?.toLowerCase() === material &&
          (colour === null || s.color_hex?.toUpperCase() === colour),
      )
    : undefined;
  if (same) return { kind: 'spool', spool_id: same.id };
  const plain = PLAIN_MATERIALS.find((m) => m.toLowerCase() === material);
  if (plain) return { kind: 'material', material: plain, color_hex: request.color_hex };
  const first = spools[0];
  return first ? { kind: 'spool', spool_id: first.id } : null;
}

/** The slicing to show when the page opens: the newest one of this file under way, else its current result. */
export function slicingToShow(slicings: readonly UserSlicing[], fileId: number): UserSlicing | null {
  return (
    slicings.find(
      (s) => s.file_id === fileId && (isOpenSlicing(s.status) || s.current || s.status === 'failed'),
    ) ?? null
  );
}

export function UserSlicingPage() {
  const t = useT();
  const s = t.slicing;
  const u = t.userSlicing;
  const params = useParams();
  const requestId = Number(params.id);
  const fileId = Number(params.fileId);
  const navigate = useNavigate();
  const desktop = useMedia(DESKTOP);
  const user = useCurrentUser();

  const { data: job, isPending: jobPending } = useJob(requestId);
  const catalog = useSlicingCatalog();
  const filaments = useFilaments();
  const slicings = useUserSlicings(requestId);
  const start = useStartUserSlicing(requestId);
  const cancel = useCancelUserSlicing(requestId);
  const discard = useDiscardUserSlicing(requestId);

  const file = job?.files.find((f) => f.id === fileId && !f.deleted_at) ?? null;
  const isStl = file !== null && previewExtension(file.filename) === 'stl';
  const requestUrl = `/job/${requestId}`;
  const spools = filaments.data?.spools ?? [];
  const profileList = useMemo(() => catalogProfiles(catalog.data), [catalog.data]);
  const waiting = job?.status === 'queued';

  // --- The slicing shown: resumed when the page opens, else the one just started ---
  const [slicingId, setSlicingId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || !slicings.data) return;
    resumed.current = true;
    setSlicingId(slicingToShow(slicings.data.slicings, fileId)?.id ?? null);
  }, [slicings.data, fileId]);
  const initial = slicings.data?.slicings.find((x) => x.id === slicingId);
  const current = useUserSlicing(slicingId, initial);
  const slicing = current.data && current.data.file_id === fileId ? current.data : null;
  const status = slicing?.status ?? null;
  /** An admin may have sliced the request: its owner sees that, but ends only their own. */
  const mine = slicing !== null && user != null && (user.role === 'admin' || slicing.user_id === user.id);

  // --- What the page cannot do ---
  const offline = catalog.data && (!catalog.data.connected || !catalog.data.available);
  const blocker = (() => {
    if (catalog.error?.status === 403) return { title: t.api.errors.slicingNotAllowed, hint: null };
    if (!file) return { title: s.errors.fileMissing, hint: null };
    if (!isStl) return { title: s.errors.notStl, hint: null };
    // A slicing under way or its result is shown even while the server is away.
    if (offline && !slicing) {
      const reason = catalog.data?.reason ?? 'other';
      return {
        title: u.unavailable[reason as keyof typeof u.unavailable] ?? u.unavailable.other,
        hint: null,
      };
    }
    if (catalog.data && catalog.data.max_model_bytes > 0 && file.size > catalog.data.max_model_bytes) {
      return { title: u.tooLarge(formatBytes(catalog.data.max_model_bytes)), hint: null };
    }
    return null;
  })();

  // --- The model ---
  const [positions, setPositions] = useState<Float32Array | null>(null);
  const [modelError, setModelError] = useState(false);
  const fileUrl = !blocker && file ? file.url : null;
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
  const [choice, setChoice] = useState<SlicingFilamentChoice | null>(null);
  const [sheet, setSheet] = useState<'filament' | 'profile' | null>(null);
  const [profileDraft, setProfileDraft] = useState<string | null>(null);

  useEffect(() => {
    if (!profileList || profileList.length === 0) return;
    if (profileId === null || !profileList.some((p) => p.id === profileId)) {
      setProfileId(defaultProfile(profileList, rememberedProfileId())?.id ?? null);
    }
  }, [profileList, profileId]);
  useEffect(() => {
    if (choice === null && job && filaments.data) setChoice(defaultChoice(spools, job));
  }, [choice, job, filaments.data, spools]);
  const profile = profileList?.find((p) => p.id === profileId) ?? null;

  useEffect(() => {
    if (!faceMode || faces || !positions) return;
    const timer = window.setTimeout(() => setFaces(flatFaces(positions)), 30);
    return () => window.clearTimeout(timer);
  }, [faceMode, faces, positions]);
  useEffect(() => setFaces(null), [positions]);

  // A slicing that is shown takes its settings into the set-up.
  const adopted = useRef<string | null>(null);
  useEffect(() => {
    if (!slicing || adopted.current === slicing.id) return;
    adopted.current = slicing.id;
    if (slicing.rotate) setTurn(quatOfRotation(slicing.rotate));
    setOrient(slicing.orient);
    if (slicing.profile) setProfileId(slicing.profile.id);
    if (slicing.filament.spool_id !== null) setChoice({ kind: 'spool', spool_id: slicing.filament.spool_id });
    else if (slicing.filament.material)
      setChoice({
        kind: 'material',
        material: slicing.filament.material,
        color_hex: slicing.filament.color_hex,
      });
  }, [slicing]);

  const phase: 'setup' | 'progress' | 'failed' | 'check' =
    !slicing || editing || status === 'cancelled'
      ? 'setup'
      : isOpenSlicing(slicing.status)
        ? 'progress'
        : status === 'failed'
          ? 'failed'
          : status === 'done' || status === 'discarded'
            ? 'check'
            : 'setup';
  const now = useNow(phase === 'progress');
  const preview = useUserSlicingPreview(
    slicing?.id ?? null,
    phase === 'check' && slicing?.result?.preview === true,
  );

  // --- Layout ---
  const [headerRef, headerHeight] = useHeight<HTMLElement>();
  const [sheetRef, sheetHeight] = useHeight<HTMLElement>();
  const [toolsRef, toolsHeight] = useHeight<HTMLDivElement>();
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
  const failMessage = (error: unknown) => (error instanceof ApiError ? error.message : errorMessage(error));
  const startSlicing = () => {
    if (!profile || !choice) return;
    start.mutate(
      {
        file_id: fileId,
        profile_id: profile.id,
        filament: choice,
        orient,
        ...(orient ? {} : { rotate: rotationOf(turn) }),
      },
      {
        onSuccess: (next) => {
          rememberProfile(profile.id);
          setEditing(false);
          setFaceMode(false);
          adopted.current = next.id;
          setSlicingId(next.id);
        },
        onError: (error) => toast.error(failMessage(error)),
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
      onError: (error) => toast.error(failMessage(error)),
    });
  };
  const discardSlicing = () => {
    if (!slicing) return;
    discard.mutate(slicing.id, {
      onSuccess: () => toast.success(u.check.discarded),
      onError: (error) => toast.error(failMessage(error)),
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
  const back = () => {
    if ((phase === 'check' || phase === 'failed') && waiting) setEditing(true);
    else void navigate(requestUrl);
  };

  if (jobPending || (catalog.isPending && !catalog.error))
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
        <EmptyState icon={ServerOff} title={blocker.title}>
          {blocker.hint}
        </EmptyState>
      </Centered>
    );
  }

  const filamentTitle = choiceLabel(choice, spools) ?? u.filament.none;
  const filamentColor = choiceColor(choice, spools);
  const resultLabel = !slicing
    ? null
    : slicing.filament.spool_id !== null
      ? (choiceLabel({ kind: 'spool', spool_id: slicing.filament.spool_id }, spools) ??
        slicing.filament.material)
      : slicing.filament.material;
  const resultProfile = slicing?.profile ? profileList?.find((p) => p.id === slicing.profile?.id) : undefined;
  const resultProfileTexts = resultProfile
    ? profileTexts(resultProfile, t)
    : slicing?.profile
      ? profileTextsOfName(slicing.profile, t)
      : null;
  const profileView = profile ? profileTexts(profile, t) : null;
  const nozzle = catalog.data?.nozzle ? { ...catalog.data.nozzle, known: true } : null;
  const leftToday = catalog.data?.left_today ?? null;
  const sliceDisabled =
    !profile || !choice || !positions || start.isPending || offline === true || leftToday === 0 || !waiting;

  const sliceButton = (
    <div className="space-y-2">
      <button
        type="button"
        className="btn btn-primary w-full"
        disabled={sliceDisabled}
        onClick={startSlicing}
      >
        {start.isPending && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
        {s.slice}
      </button>
      {leftToday !== null && (
        <p className="muted text-center text-xs">{leftToday === 0 ? u.noneLeft : u.leftToday(leftToday)}</p>
      )}
    </div>
  );

  const dock = (
    <div className="card divide-y divide-line overflow-hidden">
      <button
        type="button"
        className="flex min-h-[72px] w-full items-center gap-3 px-4 py-2 text-left hover:bg-raised"
        onClick={() => setSheet('filament')}
      >
        <SpoolSwatchRing color={filamentColor} className="size-10" />
        <span className="min-w-0 flex-1">
          <span className="lbl block">{u.filament.title}</span>
          <span className="block truncate text-[17px] font-semibold">{filamentTitle}</span>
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
        </span>
        <span aria-hidden className="muted text-lg">
          ›
        </span>
      </button>
      {nozzle && <NozzleInfo nozzle={nozzle} row />}
    </div>
  );

  const setupPanel = desktop ? (
    <div className="flex min-h-full flex-col">
      <div className="flex-1 space-y-6 p-5">
        <section className="space-y-3">
          <h2 className="section-title">{u.filament.title}</h2>
          <FilamentPicker spools={spools} value={choice} onChange={setChoice} />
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
          <UserSlicingProgress
            slicing={slicing}
            now={now}
            onCancel={mine ? cancelSlicing : undefined}
            cancelling={cancel.isPending}
          />
        )}
        {phase === 'failed' && slicing && (
          <SlicingFailed
            slicing={slicing}
            calm={slicing.error?.code === SLICED_BY_ADMIN ? u.slicedByAdmin : undefined}
            onBack={() => setEditing(true)}
          />
        )}
        {phase === 'check' && slicing && (
          <UserSlicingCheck
            slicing={slicing}
            filamentLabel={resultLabel}
            profileTitle={resultProfileTexts?.title ?? ''}
            profileSupports={resultProfileTexts?.supports ?? null}
            mock={catalog.data?.mock === true}
            waiting={waiting && slicing.status === 'done'}
            mine={mine}
            onAgain={() => setEditing(true)}
            onDiscard={discardSlicing}
            discarding={discard.isPending}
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
      <title>{`${u.title} · ${job?.title ?? ''} · ${appName()}`}</title>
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
                color={(phase === 'setup' ? filamentColor : slicing?.filament.color_hex)?.slice(0, 7) ?? null}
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
          backLabel={(phase === 'check' || phase === 'failed') && waiting ? s.backToSetup : s.backToRequest}
          onBack={back}
          facts={[job?.title ?? '', user && job && user.id !== job.user_id ? job.user_name : ''].filter(
            Boolean,
          )}
          filename={file?.filename ?? ''}
          printer={null}
          ams={null}
          title={u.title}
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

      <BottomSheet open={sheet === 'filament'} onClose={() => setSheet(null)} title={u.filament.title}>
        <FilamentPicker
          spools={spools}
          value={choice}
          onChange={(next) => {
            setChoice(next);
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
