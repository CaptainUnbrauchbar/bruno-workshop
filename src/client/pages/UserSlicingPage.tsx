// Slicing one's own request (slicing for users; `slicing.own`): "Slice" on a model of one's waiting 3D request opens
// the model full screen, as the admin's slicing view does: turn it, lay it on a face or let OrcaSlicer orient it,
// choose the filament (a spool of the workshop or a material) and a profile of the server, "Slice". The bridge slices
// on the server through the app (`/api/slicing/*`); the page follows it every 2 s and resumes it when opened again,
// a push says when it ended. Check: the layer preview, time, grams, the filament's cost (an estimate).
//
// A 3MF project (docs/SLICING_3MF.md in the umbrella repo) adds the choice of its plate – each has a result of its
// own –, a filament for every colour or everything in one, and the settings of its author to compare.
//
// Safety: the result is a job of the bridge's queue ON HOLD. Nothing here prints: an admin releases it.

import { FileBox, LoaderCircle, ServerOff } from 'lucide-react';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import type { SlicingProfile } from '../../shared/bridgeSlicing';
import type { Spool } from '../../shared/schemas';
import { copiesThatFit, isSlicedFile, SLICING_OLD_BRIDGE, sliceableFormat } from '../../shared/slicing';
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
  AuthorSettings,
  hasAuthorSettings,
  notTaken,
  NotTakenLine,
} from '../components/slicing/AuthorSettings';
import {
  ColourPicker,
  ColourRows,
  FilamentStack,
  OneColourSwitch,
  useColourSummary,
} from '../components/slicing/ColourRows';
import {
  choiceColor,
  choiceLabel,
  FilamentPicker,
  PLAIN_MATERIALS,
  spoolFilaments,
} from '../components/slicing/FilamentPicker';
import { Copies } from '../components/slicing/Copies';
import { NozzleInfo } from '../components/slicing/NozzleInfo';
import { OtherModels, OtherModelsRow, useOtherModels } from '../components/slicing/OtherModels';
import { profileTexts, profileTextsOfName, ProfilePicker } from '../components/slicing/ProfilePicker';
import { ProjectPlates, usePlateTitle } from '../components/slicing/ProjectPlates';
import {
  CutOutNote,
  cutOutNoteHeight,
  DockRow,
  PlateRow,
  SliceButtons,
  slicingFailure,
  stageColors,
  StageMessage,
} from '../components/slicing/ProjectSetup';
import { SlicingHeader } from '../components/slicing/SlicingHeader';
import { SlicingFailed } from '../components/slicing/SlicingSheets';
import { SpoolSwatchRing } from '../components/slicing/SpoolPicker';
import { FacePanel, TurnTools } from '../components/slicing/TurnTools';
import { plainFilament, useColours, type UsedFilament } from '../components/slicing/useColours';
import { useSliceModel } from '../components/slicing/useSliceModel';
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
import { formatBytes, formatNumber } from '../lib/format';
import {
  defaultProfile,
  IDENTITY,
  isTurned,
  layOnFace,
  nextPlate,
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

/** The slicing to show when the page opens: the newest one of this file (and plate) under way, else its current
 * result. */
export function slicingToShow(
  slicings: readonly UserSlicing[],
  fileId: number,
  plate: number | null = null,
): UserSlicing | null {
  return (
    slicings.find(
      (s) =>
        s.file_id === fileId &&
        (plate === null || s.plate === plate) &&
        (isOpenSlicing(s.status) || s.current || s.status === 'failed'),
    ) ?? null
  );
}

export function UserSlicingPage() {
  const t = useT();
  const s = t.slicing;
  const u = t.userSlicing;
  const colourSummary = useColourSummary();
  const plateTitle = usePlateTitle();
  const params = useParams();
  const requestId = Number(params.id);
  const fileId = Number(params.fileId);
  const [search] = useSearchParams();
  const namedPlate = Number(search.get('plate')) || null;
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
  const format = file ? sliceableFormat(file.filename) : null;
  const requestUrl = `/job/${requestId}`;
  const spools = useMemo(() => filaments.data?.spools ?? [], [filaments.data]);
  const profileList = useMemo(() => catalogProfiles(catalog.data), [catalog.data]);
  const waiting = job?.status === 'queued';

  // --- The slicing shown: resumed when the page opens, else the one just started ---
  const [slicingId, setSlicingId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || !slicings.data) return;
    resumed.current = true;
    setSlicingId(slicingToShow(slicings.data.slicings, fileId, namedPlate)?.id ?? null);
  }, [slicings.data, fileId, namedPlate]);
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
    if (isSlicedFile(file.filename))
      return { title: s.project.refused, hint: s.failures.project_sliced, icon: FileBox };
    if (!format) return { title: s.errors.notStl, hint: null };
    // A slicing under way or its result is shown even while the server is away.
    if (offline && !slicing) {
      const reason = catalog.data?.reason ?? 'other';
      return {
        title: u.unavailable[reason as keyof typeof u.unavailable] ?? u.unavailable.other,
        hint: null,
      };
    }
    // While the bridge is away the catalog says nothing of its formats; a result is shown then.
    const formats: readonly string[] = catalog.data?.model_formats ?? SLICING_OLD_BRIDGE.model_formats;
    if (catalog.data && !offline && !formats.includes(format))
      return { title: s.errors.noProjects, hint: s.errors.noProjectsHint };
    if (catalog.data && catalog.data.max_model_bytes > 0 && file.size > catalog.data.max_model_bytes) {
      return { title: u.tooLarge(formatBytes(catalog.data.max_model_bytes)), hint: null };
    }
    return null;
  })();

  // --- The model ---
  const [plateNumber, setPlateNumber] = useState<number | null>(namedPlate);
  const model = useSliceModel(!blocker && file ? file.url : null, format, plateNumber);
  const { project, plate, stage } = model;
  const positions = stage?.positions ?? null;
  /** An STL, or a plate with a single object: only that is turned. */
  const movable = positions !== null && (plate === null || plate.objects === 1);

  // --- Set up ---
  const [turn, setTurn] = useState<Quat>(IDENTITY);
  const [axis, setAxis] = useState<Axis>('z');
  const [step, setStep] = useState(45);
  const [orient, setOrient] = useState(false);
  /** `null`: as many as the request asks for. */
  const [chosenCopies, setCopies] = useState<number | null>(null);
  const [faceMode, setFaceMode] = useState(false);
  const [faces, setFaces] = useState<FaceIndex | null>(null);
  const [selectedFace, setSelectedFace] = useState<number | null>(null);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [choice, setChoice] = useState<SlicingFilamentChoice | null>(null);
  const [sheet, setSheet] = useState<'plates' | 'colours' | 'filament' | 'profile' | 'others' | null>(null);
  /** The colour a filament is being chosen for. */
  const [pickFor, setPickFor] = useState<number | null>(null);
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

  // A filament for every colour of the plate: a spool of the workshop, or a material in the project's colour. What
  // is in the printer is not shown to a person: the admin's pre-flight finds it.
  const candidates = useMemo(() => spoolFilaments(spools), [spools]);
  const colours = useColours({
    project,
    plate,
    candidates,
    max: catalog.data?.max_filaments ?? SLICING_OLD_BRIDGE.max_filaments,
    material: job?.material ?? null,
    plain: true,
  });
  const { adopt } = colours;
  const maxCopies = catalog.data?.max_copies ?? SLICING_OLD_BRIDGE.max_copies;
  /** A plate with several objects is copied as a whole: how often is not what the request counts. */
  const wholePlate = plate !== null && plate.objects > 1;
  const wished = job?.quantity ?? 1;
  const others = useOtherModels({
    files: job?.files,
    fileId,
    copies: chosenCopies ?? 1,
    maxModels: catalog.data?.max_models ?? SLICING_OLD_BRIDGE.max_models,
    maxCopies,
  });
  const { adopt: adoptOthers } = others;
  /** What the other models on the plate leave of the pieces. */
  const mostCopies = maxCopies - others.pieces;
  const copies = Math.min(mostCopies, chosenCopies ?? (wholePlate ? 1 : wished));
  /** Each colour in a filament of its own; else everything in the one. */
  const inColours = colours.several && !colours.one;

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
    setCopies(slicing.copies);
    adoptOthers(slicing.others);
    if (slicing.profile) setProfileId(slicing.profile.id);
    setPlateNumber(slicing.plate);
    if (slicing.filament.spool_id !== null) setChoice({ kind: 'spool', spool_id: slicing.filament.spool_id });
    else if (slicing.filament.material)
      setChoice({
        kind: 'material',
        material: slicing.filament.material,
        color_hex: slicing.filament.color_hex,
      });
  }, [slicing]);
  /** What a filament of a slicing is among those to choose from now. */
  const findFilament = (used: UsedFilament) =>
    used.spool_id !== null
      ? (candidates.find(({ choice }) => choice.kind === 'spool' && choice.spool_id === used.spool_id) ??
        null)
      : used.material
        ? plainFilament(used.material, used.color_hex)
        : null;
  const adoptedColours = useRef<string | null>(null);
  const candidatesKnown = !filaments.isPending;
  useEffect(() => {
    if (!slicing || !candidatesKnown || adoptedColours.current === slicing.id) return;
    adoptedColours.current = slicing.id;
    adopt(slicing.filaments, findFilament);
  }, [slicing, candidatesKnown, adopt]);

  // The current results of the project's plates.
  const results = (slicings.data?.slicings ?? []).filter((x) => x.file_id === fileId && x.current);
  const result = plate ? (results.find((x) => x.plate === plate.number) ?? null) : null;
  const sliced = new Set(results.flatMap((x) => x.plate ?? []));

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
      top: headerHeight + 8 + (desktop ? 0 : cutOutNoteHeight(stage)),
      bottom: phase === 'setup' ? floatingBottom + toolsHeight + 8 : desktop ? 16 : sheetHeight + 8,
    }),
    [headerHeight, phase, floatingBottom, toolsHeight, desktop, sheetHeight, stage],
  );
  const previewInsets = useMemo(
    () => ({ top: headerHeight, bottom: desktop ? 8 : sheetHeight }),
    [headerHeight, desktop, sheetHeight],
  );

  // --- Actions ---
  const failMessage = (error: unknown) => (error instanceof ApiError ? error.message : errorMessage(error));
  const startSlicing = () => {
    if (!profile || (!choice && !inColours)) return;
    const turned = movable && (!plate || orient || isTurned(turn));
    start.mutate(
      {
        file_id: fileId,
        profile_id: profile.id,
        ...(plate && { plate: plate.number }),
        ...(inColours
          ? {
              filaments: [...colours.chosen].flatMap(([colour, { choice: filament }]) =>
                filament.kind === 'slot' ? [] : [{ colour, filament }],
              ),
            }
          : { filament: choice! }),
        orient: turned && orient,
        ...(turned && !orient ? { rotate: rotationOf(turn) } : {}),
        copies,
        ...(others.pieces > 0 && { others: others.chosen }),
      },
      {
        onSuccess: (next) => {
          rememberProfile(profile.id);
          setEditing(false);
          setFaceMode(false);
          adopted.current = next.id;
          adoptedColours.current = next.id;
          setSlicingId(next.id);
        },
        onError: (error) => toast.error(failMessage(error)),
      },
    );
  };
  const choosePlate = (number: number) => {
    if (number === plate?.number) return;
    setPlateNumber(number);
    setTurn(IDENTITY);
    setOrient(false);
    setCopies(null);
    setFaceMode(false);
    setSelectedFace(null);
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
  const faceOptions = useMemo(() => {
    if (!faces || !positions) return [];
    return faceCandidates(faces, turn).map((index) => {
      const [w, h] = faceExtent(positions, faces.face(index)!, turn);
      return { index, size: faceSizeText(w, h) };
    });
  }, [faces, positions, turn]);
  const chosenSize = useMemo(() => {
    if (selectedFace === null || !faces || !positions) return null;
    const face = faces.face(selectedFace);
    if (!face) return null;
    const [w, h] = faceExtent(positions, face, turn);
    return faceSizeText(w, h);
  }, [selectedFace, faces, positions, turn]);
  const layDown = () => {
    const face = selectedFace !== null ? faces?.face(selectedFace) : undefined;
    if (!face) return;
    setOrient(false);
    setTurn((q) => layOnFace(q, face.normal));
    setSelectedFace(null);
    setFaceMode(false);
  };
  /** Back in the set-up; of too many copies the number that fits stands there. */
  const toSetup = () => {
    const fit = copiesThatFit(slicing?.error);
    if (fit !== null) setCopies(fit);
    setEditing(true);
  };
  const back = () => {
    if ((phase === 'check' || phase === 'failed') && waiting) toSetup();
    else void navigate(requestUrl);
  };

  if (jobPending || (catalog.isPending && !catalog.error))
    return (
      <Centered>
        <Busy text={t.common.loading} />
      </Centered>
    );
  // What the browser read says no only before the slicing: a result of another device is shown.
  const refused =
    phase === 'setup' && model.problem && model.problem !== 'load'
      ? { title: s.project.refused, hint: slicingFailure(model.problem, t), icon: FileBox }
      : null;
  const stop = blocker ?? refused;
  if (stop) {
    return (
      <Centered>
        <button
          type="button"
          className="btn btn-ghost -ml-3 px-3 font-semibold"
          onClick={() => void navigate(requestUrl)}
        >
          ← {s.backToRequest}
        </button>
        <EmptyState icon={stop.icon ?? ServerOff} title={stop.title}>
          {stop.hint}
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
    !profile ||
    (inColours ? colours.problems.length > 0 : !choice) ||
    !model.ready ||
    start.isPending ||
    offline === true ||
    leftToday === 0 ||
    !waiting;
  // A print in several filaments: each with what it takes.
  const usedFilaments = slicing?.filaments ?? [];
  const amounts = usedFilaments.map((used, index) => ({
    key: String(index),
    place: null,
    spool: used.spool_id !== null,
    name: findFilament(used)?.name ?? used.material ?? s.spool.unknown,
    color: used.color_hex?.slice(0, 7) ?? null,
    grams: used.grams,
    purgedGrams: used.purged_grams,
  }));
  const usedColor = (colour: number) =>
    (usedFilaments.find((used) => used.colours.includes(colour)) ?? slicing?.filament)?.color_hex;
  const setupColor = (colour: number) => (inColours ? colours.chosen.get(colour)?.color : filamentColor);
  const severalPlates = project !== null && project.plates.length > 1;
  const next = project && plate ? nextPlate(project.plates, plate.number, sliced) : null;
  const lost = notTaken(project, plate, t);
  const author = project && plate && hasAuthorSettings(project, plate, t) && (
    <AuthorSettings project={project} plate={plate} />
  );

  const sliceButton = (
    <div className="space-y-2">
      <SliceButtons
        disabled={sliceDisabled}
        pending={start.isPending}
        onSlice={startSlicing}
        onShowResult={
          result &&
          (() => {
            setSlicingId(result.id);
            setEditing(false);
          })
        }
      />
      {leftToday !== null && (
        <p className="muted text-center text-xs">{leftToday === 0 ? u.noneLeft : u.leftToday(leftToday)}</p>
      )}
    </div>
  );

  const copiesControl = (row: boolean) =>
    maxCopies > 1 && (
      <Copies
        value={copies}
        max={mostCopies}
        wished={wished}
        wholePlate={wholePlate}
        onChange={setCopies}
        row={row}
      />
    );

  const dock = (
    <div className="card divide-y divide-line overflow-hidden">
      {severalPlates && plate && <PlateRow plate={plate} onClick={() => setSheet('plates')} />}
      {inColours ? (
        <DockRow
          label={s.project.colours.title}
          title={colourSummary(colours)}
          picture={<FilamentStack colours={colours} />}
          onClick={() => setSheet('colours')}
        >
          {colours.problems.length > 0 && (
            <span className="block text-xs text-warn">{s.project.colours.incomplete}</span>
          )}
        </DockRow>
      ) : (
        <DockRow
          label={u.filament.title}
          title={filamentTitle}
          picture={<SpoolSwatchRing color={filamentColor} className="size-10" />}
          onClick={() => setSheet(colours.several ? 'colours' : 'filament')}
        >
          {colours.several && <span className="muted block text-xs">{s.project.colours.inOne}</span>}
        </DockRow>
      )}
      <DockRow
        label={s.profile.title}
        title={profileView?.title ?? s.profile.none}
        onClick={() => {
          setProfileDraft(profileId);
          setSheet('profile');
        }}
      >
        {profileView && <span className="muted block truncate text-xs">{profileView.supports}</span>}
        <NotTakenLine entries={lost} />
      </DockRow>
      {copiesControl(true)}
      {others.files.length > 0 && <OtherModelsRow others={others} onClick={() => setSheet('others')} />}
      {nozzle && <NozzleInfo nozzle={nozzle} row />}
    </div>
  );

  const setupPanel = desktop ? (
    <div className="flex min-h-full flex-col">
      <div className="flex-1 space-y-6 p-5">
        {severalPlates && (
          <section className="space-y-3">
            <h2 className="section-title">{s.project.plates.title}</h2>
            <ProjectPlates
              project={project}
              value={plate?.number ?? null}
              sliced={sliced}
              onChange={choosePlate}
            />
          </section>
        )}
        <section className={cn('space-y-3', severalPlates && 'border-t border-line pt-5')}>
          <h2 className="section-title">{inColours ? s.project.colours.title : u.filament.title}</h2>
          {colours.several && <OneColourSwitch colours={colours} />}
          {inColours ? (
            <ColourRows colours={colours} filaments={project?.filaments ?? []} onChoose={setPickFor} />
          ) : (
            <FilamentPicker spools={spools} value={choice} onChange={setChoice} />
          )}
        </section>
        <section className="space-y-3 border-t border-line pt-5">
          <h2 className="section-title">{s.profile.title}</h2>
          {profileList ? (
            <ProfilePicker profiles={profileList} value={profileId} onChange={setProfileId} />
          ) : (
            <Busy text={t.common.loading} />
          )}
        </section>
        {maxCopies > 1 && <section className="border-t border-line pt-5">{copiesControl(false)}</section>}
        {others.files.length > 0 && (
          <section className="space-y-3 border-t border-line pt-5">
            <h2 className="section-title">{s.others.title}</h2>
            <OtherModels others={others} orient={orient} />
          </section>
        )}
        {author && (
          <section className="space-y-2 border-t border-line pt-5">
            <h2 className="section-title">{s.project.author.title}</h2>
            {author}
          </section>
        )}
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
            onBack={toSetup}
          />
        )}
        {phase === 'check' && slicing && (
          <UserSlicingCheck
            slicing={slicing}
            filamentLabel={resultLabel}
            filaments={amounts}
            profileTitle={resultProfileTexts?.title ?? ''}
            profileSupports={resultProfileTexts?.supports ?? null}
            mock={catalog.data?.mock === true}
            waiting={waiting && slicing.status === 'done'}
            mine={mine}
            onAgain={() => setEditing(true)}
            onDiscard={discardSlicing}
            discarding={discard.isPending}
            notTaken={lost}
            next={
              next === null || !waiting
                ? null
                : {
                    label: s.project.plates.next(formatNumber(next)),
                    onClick: () => {
                      choosePlate(next);
                      setEditing(true);
                    },
                  }
            }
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
        ) : stage ? (
          <ViewerBoundary
            key={fileId}
            fallback={<p className="muted p-8 text-center text-sm">{t.files.viewerFailed}</p>}
          >
            <Suspense fallback={stageFallback}>
              <SlicingStage
                model={stage}
                colors={stageColors(stage, phase === 'setup' ? setupColor : usedColor)}
                turn={turn}
                axis={phase === 'setup' && movable && !orient ? axis : null}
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
          <StageMessage model={model} top={headerHeight} />
        )}
        {!showPreview && <CutOutNote stage={stage} top={headerHeight} />}

        <SlicingHeader
          ref={headerRef}
          step={phase === 'check' ? 'check' : 'setup'}
          backLabel={(phase === 'check' || phase === 'failed') && waiting ? s.backToSetup : s.backToRequest}
          onBack={back}
          facts={[
            job?.title ?? '',
            user && job && user.id !== job.user_id ? job.user_name : '',
            severalPlates && plate && phase !== 'setup' ? plateTitle(plate) : '',
          ].filter(Boolean)}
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

        {phase === 'setup' && movable && (
          <div
            ref={toolsRef}
            className="pointer-events-none absolute inset-x-4 lg:left-1/2 lg:w-[560px] lg:-translate-x-1/2"
            style={{ bottom: floatingBottom }}
          >
            {faceMode ? (
              <FacePanel
                chosen={chosenSize}
                candidates={faceOptions}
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

      <BottomSheet open={sheet === 'others'} onClose={() => setSheet(null)} title={s.others.title}>
        <OtherModels others={others} orient={orient} />
      </BottomSheet>

      <BottomSheet open={sheet === 'plates'} onClose={() => setSheet(null)} title={s.project.plates.title}>
        {project && (
          <ProjectPlates
            project={project}
            value={plate?.number ?? null}
            sliced={sliced}
            onChange={(number) => {
              choosePlate(number);
              setSheet(null);
            }}
          />
        )}
      </BottomSheet>

      <BottomSheet open={sheet === 'colours'} onClose={() => setSheet(null)} title={s.project.colours.title}>
        <div className="space-y-4">
          <OneColourSwitch colours={colours} />
          {inColours ? (
            <ColourRows colours={colours} filaments={project?.filaments ?? []} onChoose={setPickFor} />
          ) : (
            <FilamentPicker
              spools={spools}
              value={choice}
              onChange={(next) => {
                setChoice(next);
                setSheet(null);
              }}
            />
          )}
        </div>
      </BottomSheet>

      <BottomSheet
        open={pickFor !== null}
        onClose={() => setPickFor(null)}
        title={s.project.colours.pickFor(formatNumber(pickFor ?? 0))}
      >
        {pickFor !== null && (
          <ColourPicker
            color={project?.filaments[pickFor - 1]?.color ?? null}
            candidates={candidates}
            value={colours.chosen.get(pickFor) ?? null}
            plain
            onChange={(filament) => {
              colours.pick(pickFor, filament);
              setPickFor(null);
            }}
          />
        )}
      </BottomSheet>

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
        {author && (
          <section className="mt-4 space-y-2 border-t border-line pt-4">
            <h3 className="lbl">{s.project.author.title}</h3>
            {author}
          </section>
        )}
      </BottomSheet>
    </div>
  );
}
