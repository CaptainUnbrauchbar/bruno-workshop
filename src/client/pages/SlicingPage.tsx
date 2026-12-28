// The slicing view (AP-61, variant A as the owner chose it): "Print now" on a model of a request opens it full screen.
// Set up: the model on the plate with floating turn tools (axis, step, turn, lay on a face, auto-orient), a dock with
// the spool and the profile (sheets on the phone, a column on the desktop), "Slice". The bridge slices on the server
// (`POST /api/slicings`) and keeps going when the view is left; the view follows it live and resumes it when opened
// again. Check: the layer preview, time and grams, warnings (a spool that runs short only warns; "Other spool" slices
// again), and the way to the queue.
//
// A 3MF project (docs/SLICING_3MF.md in the umbrella repo) adds the choice of its plate – each has a result of its
// own –, a filament for every colour or everything in one, and the settings of its author to compare. A plate with
// several objects stays as its author laid it out: no turn tools.
//
// Safety: the result is an ordinary job of the bridge's queue, ON HOLD. Nothing here releases or starts a print:
// releasing, its pre-flight and the plate's confirmation stay the queue's (components/printer/BridgeQueueView.tsx).
// Powering the printer on, the camera's plate check and waiting for the printer to boot belong to AP-62.

import { FileBox, LoaderCircle, ServerOff, Settings, type LucideIcon } from 'lucide-react';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import type { Slicing, SlicingUsedFilament, StartSlicingBody } from '../../shared/bridgeSlicing';
import type { PlateType } from '../../shared/printer';
import { copiesThatFit, isSlicedFile, SLICING_OLD_BRIDGE, sliceableFormat } from '../../shared/slicing';
import { BridgeError } from '../api/bridge';
import { useSpoolWeights } from '../api/inventory/queries';
import { useFilaments, useJob } from '../api/queries';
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
import { Copies } from '../components/slicing/Copies';
import { spoolFilaments } from '../components/slicing/FilamentPicker';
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
import { profileTexts, profileTextsOfName, ProfilePicker } from '../components/slicing/ProfilePicker';
import { NozzleInfo } from '../components/slicing/NozzleInfo';
import { OtherModels, OtherModelsRow, useOtherModels } from '../components/slicing/OtherModels';
import { PlatePicker } from '../components/slicing/PlatePicker';
import { SlicingHeader } from '../components/slicing/SlicingHeader';
import { SlicingCheck, SlicingFailed, SlicingProgress } from '../components/slicing/SlicingSheets';
import { SpoolPicker, SpoolSwatchRing } from '../components/slicing/SpoolPicker';
import { FacePanel, TurnTools } from '../components/slicing/TurnTools';
import { useColours } from '../components/slicing/useColours';
import { useSliceModel } from '../components/slicing/useSliceModel';
import { useT } from '../i18n';
import { appName } from '../lib/appConfig';
import { bridgeActionErrorMessage } from '../lib/bridgeQueue';
import { cn } from '../lib/cn';
import { formatBytes, formatClock, formatNumber } from '../lib/format';
import { printerPoweredOff } from '../lib/plug';
import type { ColourFilament } from '../lib/projectColours';
import {
  defaultProfile,
  defaultSpool,
  IDENTITY,
  isActiveSlicing,
  isSliceable,
  isTurned,
  layOnFace,
  nextPlate,
  printerReadiness,
  quatOfRotation,
  rememberedProfileId,
  rememberProfile,
  resultsByPlate,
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
import {
  Busy,
  Centered,
  DESKTOP,
  faceSizeText,
  useHeight,
  useMedia,
  useNow,
} from '../components/slicing/view';

const SlicingStage = lazy(() => import('../components/slicing/SlicingStage'));
const LayerPreview = lazy(() => import('../components/slicing/LayerPreview'));

/** What is in the AMS as a filament for a colour; its material as the printer reports it, which the bridge takes. */
const slotFilament = (option: SpoolOption, place: string): ColourFilament => ({
  key: option.key,
  choice: { kind: 'slot', target: option.target },
  spoolId: option.slot.spool?.id ?? null,
  name: option.name ?? option.material ?? '',
  place,
  material: option.slot.reported?.tray_type || option.material,
  color: option.colorHex?.slice(0, 7) ?? null,
  grams: option.grams,
});

/** Shown instead of the view. */
interface Blocker {
  icon?: LucideIcon;
  title: string;
  hint?: string | null;
  link?: { to: string; text: string };
}

export function SlicingPage() {
  const t = useT();
  const s = t.slicing;
  const colourSummary = useColourSummary();
  const plateTitle = usePlateTitle();
  const params = useParams();
  const requestId = Number(params.id);
  const fileId = Number(params.fileId);
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const namedSlicing = search.get('slicing');
  const namedPlate = Number(search.get('plate')) || null;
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
  const format = file ? sliceableFormat(file.filename) : null;
  const requestUrl = `/admin/job/${requestId}`;

  // --- What the page cannot do: it shows that instead of the view, and loads nothing for it ---
  const setUpLink = { to: '/more', text: s.errors.setUp };
  const queueLink = { to: '/admin/printer?tab=queue', text: s.errors.toQueue };
  const blocker = ((): Blocker | null => {
    if (!settings) return { icon: Settings, title: s.errors.noBridge, link: setUpLink };
    if (!file) return { title: s.errors.fileMissing };
    if (isSlicedFile(file.filename))
      return { icon: FileBox, title: s.project.refused, hint: s.slicedBelongsInQueue, link: queueLink };
    if (!format) return { title: s.errors.notStl };
    if (health.data && !canSlice) return { title: s.errors.cannotSlice, hint: s.errors.cannotSliceHint };
    // Without a known nozzle the bridge has no printer preset either: the set-up says so in the nozzle's row.
    if (profiles.data?.machine === null && profiles.data.nozzle?.known !== false)
      return { title: s.profile.noMachine };
    if (profiles.data) {
      const formats: readonly string[] = profiles.data.model_formats ?? SLICING_OLD_BRIDGE.model_formats;
      if (!formats.includes(format)) return { title: s.errors.noProjects, hint: s.errors.noProjectsHint };
      if (file.size > profiles.data.max_model_bytes)
        return { title: s.errors.tooLarge(formatBytes(profiles.data.max_model_bytes)) };
    }
    return null;
  })();

  // --- The model: loaded once nothing blocks (the bridge can slice, the model fits), aborted when left ---
  const [plateNumber, setPlateNumber] = useState<number | null>(namedPlate);
  const fileUrl = !blocker && canSlice && profiles.data && file ? file.url : null;
  const model = useSliceModel(fileUrl, format, plateNumber);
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
  const [spoolKey, setSpoolKey] = useState<string | null>(null);
  const [sheet, setSheet] = useState<
    'plates' | 'colours' | 'spool' | 'profile' | 'others' | 'reslice' | null
  >(null);
  /** The colour a filament is being chosen for. */
  const [pickFor, setPickFor] = useState<number | null>(null);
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
  const weights = useSpoolWeights(settings !== null, slots.data?.slots);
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

  // A filament for every colour of the plate: what is in the AMS first, then the other spools of the workshop.
  const inventory = useFilaments();
  const candidates = useMemo(() => {
    const loaded = options.filter((option) => isSliceable(option) && !option.external);
    const inSlots = new Set(loaded.map((option) => option.slot.spool?.id));
    return [
      ...loaded.map((option) => slotFilament(option, slotLabel(option.slot, t))),
      ...spoolFilaments(inventory.data?.spools ?? []).filter(
        ({ choice }) => choice.kind !== 'spool' || !inSlots.has(choice.spool_id),
      ),
    ];
  }, [options, inventory.data, t]);
  const colours = useColours({
    project,
    plate,
    candidates,
    max: profiles.data?.max_filaments ?? SLICING_OLD_BRIDGE.max_filaments,
    material: job?.material ?? null,
    plain: false,
  });
  const { adopt } = colours;
  const maxCopies = profiles.data?.max_copies ?? SLICING_OLD_BRIDGE.max_copies;
  /** A plate with several objects is copied as a whole: how often is not what the request counts. */
  const wholePlate = plate !== null && plate.objects > 1;
  const wished = job?.quantity ?? 1;
  const others = useOtherModels({
    files: job?.files,
    fileId,
    copies: chosenCopies ?? 1,
    maxModels: profiles.data?.max_models ?? SLICING_OLD_BRIDGE.max_models,
    maxCopies,
  });
  const { adopt: adoptOthers } = others;
  /** What the other models on the plate leave of the pieces. */
  const mostCopies = maxCopies - others.pieces;
  const copies = Math.min(mostCopies, chosenCopies ?? (wholePlate ? 1 : wished));
  /** Each colour in a filament of its own; else everything in the one spool. */
  const inColours = colours.several && !colours.one;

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
    const resume = slicingToResume(slicings.data.slicings, fileId, namedSlicing, namedPlate);
    setSlicingId(resume?.id ?? null);
    if (!resume && namedSlicing) setSearch({}, { replace: true });
  }, [slicings.data, fileId, namedSlicing, namedPlate, setSearch]);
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
    setCopies(slicing.copies ?? 1);
    adoptOthers(slicing.others ?? []);
    setProfileId(slicing.profile.id);
    setPlateNumber(slicing.plate ?? null);
    if (slicing.target) setSpoolKey(targetKey(slicing.target));
  }, [slicing]);
  /** What a filament of a slicing is among those to choose from now: the spool, wherever it is by now; a slot only
   * where the app knew no spool. */
  const findFilament = ({ target, spool_id }: Pick<SlicingUsedFilament, 'target' | 'spool_id'>) =>
    candidates.find(({ key, spoolId }) =>
      spool_id !== null ? spoolId === spool_id : target !== null && key === targetKey(target),
    ) ?? null;
  const adoptedColours = useRef<string | null>(null);
  const candidatesKnown = slots.data !== undefined && !inventory.isPending;
  useEffect(() => {
    if (!slicing || !candidatesKnown || adoptedColours.current === slicing.id) return;
    adoptedColours.current = slicing.id;
    adopt(slicing.filaments ?? [], findFilament);
  }, [slicing, candidatesKnown, adopt]);

  // The results of the project's plates, and of this one: slicing it again replaces its job.
  const results = useMemo(
    () => resultsByPlate(slicings.data?.slicings ?? [], fileId),
    [slicings.data, fileId],
  );
  const result = results.get(plate?.number ?? null) ?? null;
  const sliced = useMemo(() => new Set([...results.keys()].filter((key) => key !== null)), [results]);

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
  const turnBody =
    !movable || (plate && !orient && !isTurned(turn))
      ? {}
      : orient
        ? { orient }
        : { rotate: rotationOf(turn) };
  const startSlicing = (overrides: { target?: SpoolOption } = {}) => {
    const target = overrides.target ?? spool;
    if (!profile || (!target && !inColours)) return;
    const body: StartSlicingBody = {
      request_id: requestId,
      file_id: fileId,
      profile_id: profile.id,
      ...(plate && { plate: plate.number }),
      ...(inColours
        ? { filaments: [...colours.chosen].map(([colour, { choice }]) => ({ colour, filament: choice })) }
        : { target: target!.target }),
      ...turnBody,
      ...(copies > 1 && { copies }),
      ...(others.pieces > 0 && { others: others.chosen }),
    };
    start.mutate(
      { body, replaceJob: (plate ? result : slicing)?.job_id ?? null },
      {
        onSuccess: (next) => {
          rememberProfile(profile.id);
          setEditing(false);
          setFaceMode(false);
          adopted.current = next.id;
          adoptedColours.current = next.id;
          setSlicingId(next.id);
          setSearch({ slicing: next.id }, { replace: true });
        },
        onError: (error) => {
          const code = error instanceof BridgeError ? error.details[0]?.path.replace(/^slicing\./, '') : null;
          toast.error(slicingFailure(code, t) ?? bridgeActionErrorMessage(error, t, window.location.origin));
        },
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
  const showResult = (shown: Slicing) => {
    setSlicingId(shown.id);
    setEditing(false);
    setSearch({ slicing: shown.id }, { replace: true });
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

  // --- Leaving: back to the set-up from a result, else to the request ---
  /** Back in the set-up; of too many copies the number that fits stands there. */
  const toSetup = () => {
    const fit = copiesThatFit(slicing?.error);
    if (fit !== null) setCopies(fit);
    setEditing(true);
  };
  const back = () => {
    if (phase === 'check' || phase === 'failed') toSetup();
    else void navigate(requestUrl);
  };

  if (jobPending)
    return (
      <Centered>
        <Busy text={t.common.loading} />
      </Centered>
    );
  // What the browser read says no only before the slicing: a result of another device is shown.
  const refused: Blocker | null =
    phase === 'setup' && model.problem && model.problem !== 'load'
      ? {
          icon: FileBox,
          title: s.project.refused,
          ...(model.problem === 'project_sliced'
            ? { hint: s.slicedBelongsInQueue, link: queueLink }
            : { hint: slicingFailure(model.problem, t) }),
        }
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
        <EmptyState
          icon={stop.icon ?? ServerOff}
          title={stop.title}
          action={
            stop.link ? (
              <Link to={stop.link.to} className="btn btn-secondary">
                {stop.link.text}
              </Link>
            ) : undefined
          }
        >
          {stop.hint}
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
  // A print in several filaments: each with what it takes.
  const usedFilaments = slicing?.filaments ?? [];
  const amounts = usedFilaments.map((used, index) => {
    const known = findFilament(used);
    return {
      key: String(index),
      place: known?.place ?? null,
      spool: used.spool_id !== null,
      name: known?.name ?? used.material ?? s.spool.unknown,
      color: used.color_hex?.slice(0, 7) ?? known?.color ?? null,
      grams: used.grams,
      purgedGrams: used.purged_grams,
      left: known?.grams ?? null,
    };
  });
  /** The spool of a print in one filament that has no slot of its own: one a person sliced through the app. */
  const loneSpool = slicing && !slicing.target ? findFilament(usedFilaments[0] ?? slicing) : null;
  const short = (
    amounts.length > 1
      ? amounts.map((entry) => ({
          label: entry.place ?? entry.name,
          ...spoolRunsShort(entry.grams, { grams: entry.left }),
        }))
      : [{ label: resultSpoolLabel ?? '', ...spoolRunsShort(slicing?.result?.filament_grams, resultSpool) }]
  ).flatMap(({ label, left, needed }) =>
    left === undefined || needed === undefined ? [] : [{ label, left, needed }],
  );
  const usedColor = (colour: number) =>
    (usedFilaments.find((used) => used.colours.includes(colour)) ?? usedFilaments[0] ?? slicing?.filament)
      ?.color_hex ?? resultSpool?.colorHex;
  const setupColor = (colour: number) => (inColours ? colours.chosen.get(colour)?.color : spool?.colorHex);
  const next = project && plate ? nextPlate(project.plates, plate.number, sliced) : null;
  // The bridge slices for the plate on the bed and refuses while none is set.
  const plateType = printer.data?.plate.type ?? null;
  const changePlate = (type: PlateType) =>
    setPlateType.mutate(type, {
      onError: (error) => toast.error(bridgeActionErrorMessage(error, t, window.location.origin)),
    });
  const filamentMissing = inColours ? colours.problems.length > 0 : !spool || !isSliceable(spool);
  const sliceDisabled = !profile || filamentMissing || !model.ready || !plateType || start.isPending;

  const sliceButton = (
    <SliceButtons
      disabled={sliceDisabled}
      pending={start.isPending}
      onSlice={() => startSlicing()}
      onShowResult={plate && result && (() => showResult(result))}
    />
  );
  const severalPlates = project !== null && project.plates.length > 1;
  const lost = notTaken(project, plate, t);
  const author = project && plate && hasAuthorSettings(project, plate, t) && (
    <AuthorSettings project={project} plate={plate} />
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
          label={s.spool.title}
          title={spoolTitle}
          picture={<SpoolSwatchRing color={spool?.colorHex ?? null} className="size-10" />}
          onClick={() => setSheet(colours.several ? 'colours' : 'spool')}
        >
          {spool?.grams != null && (
            <span className="figure muted block text-xs">
              {t.slots.grams(formatNumber(Math.round(spool.grams)))}
            </span>
          )}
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
        {/* OrcaSlicer's name only for an own profile: a server preset's title says the same. */}
        {profileView?.base && (
          <span className="figure muted block truncate text-[11px]">{profileView.base}</span>
        )}
        <NotTakenLine entries={lost} />
      </DockRow>
      {copiesControl(true)}
      {others.files.length > 0 && <OtherModelsRow others={others} onClick={() => setSheet('others')} />}
      {nozzle && <NozzleInfo nozzle={nozzle} row />}
      {printer.data && (
        <PlatePicker value={plateType} pending={setPlateType.isPending} onChange={changePlate} row />
      )}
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
          <h2 className="section-title">{inColours ? s.project.colours.title : s.spool.title}</h2>
          {colours.several && <OneColourSwitch colours={colours} />}
          {inColours ? (
            <ColourRows
              colours={colours}
              filaments={project?.filaments ?? []}
              loadedKnown={slots.data !== undefined}
              onChoose={setPickFor}
            />
          ) : (
            <SpoolPicker
              options={options}
              selected={spoolKey}
              onSelect={(o) => setSpoolKey(o.key)}
              staleNote={staleNote}
            />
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
        {phase === 'failed' && slicing && <SlicingFailed slicing={slicing} onBack={toSetup} />}
        {phase === 'check' && slicing && (
          <SlicingCheck
            slicing={slicing}
            spoolLabel={resultSpoolLabel}
            filaments={amounts}
            loadedKnown={slots.data !== undefined}
            notLoaded={loneSpool && !loneSpool.place && slots.data ? loneSpool.name : null}
            canChange={amounts.length > 1 || resultSpool !== null}
            profileTitle={resultProfileTexts?.title ?? ''}
            profileSupports={resultProfileTexts?.supports ?? null}
            short={short}
            mock={profiles.data?.mock === true}
            jobState={jobState.data}
            onOtherSpool={() => (amounts.length > 1 ? setEditing(true) : setSheet('reslice'))}
            notTaken={lost}
            next={
              next === null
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
          backLabel={phase === 'check' || phase === 'failed' ? s.backToSetup : s.backToRequest}
          onBack={back}
          facts={[
            job?.title ?? '',
            job?.user_name ?? '',
            severalPlates && plate && phase !== 'setup' ? plateTitle(plate) : '',
          ].filter(Boolean)}
          filename={file?.filename ?? ''}
          printer={readiness}
          ams={amsLine}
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

      <BottomSheet
        open={sheet === 'colours'}
        onClose={() => setSheet(null)}
        title={s.project.colours.title}
        description={staleNote ?? undefined}
      >
        <div className="space-y-4">
          <OneColourSwitch colours={colours} />
          {inColours ? (
            <ColourRows
              colours={colours}
              filaments={project?.filaments ?? []}
              loadedKnown={slots.data !== undefined}
              onChoose={setPickFor}
            />
          ) : (
            <SpoolPicker
              options={options}
              selected={spoolKey}
              staleNote={null}
              onSelect={(option) => {
                setSpoolKey(option.key);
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
        description={staleNote ?? undefined}
      >
        {pickFor !== null && (
          <ColourPicker
            color={project?.filaments[pickFor - 1]?.color ?? null}
            candidates={candidates}
            value={colours.chosen.get(pickFor) ?? null}
            plain={false}
            onChange={(filament) => {
              colours.pick(pickFor, filament);
              setPickFor(null);
            }}
          />
        )}
      </BottomSheet>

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
