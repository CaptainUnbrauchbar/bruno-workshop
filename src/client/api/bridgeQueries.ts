// React side of the bridge connection (admins only): the settings of this device, the health check, and the printer
// snapshot behind the printer view and the printer's navigation entry. The query keys hold neither the address nor
// the token.

import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { rememberBridgeFlag } from '../lib/bridgeMemory';
import {
  bridgeSettingsChangedElsewhere,
  bridgeSettingsRevision,
  forgetBridgeSettings,
  loadBridgeSettings,
  saveBridgeSettings,
  subscribeBridgeSettings,
  type BridgeSettings,
} from '../lib/bridge';
import type {
  BridgePlugStatus,
  BridgePlugSwitchRequest,
  BridgeQueueOverview,
  BridgeSlot,
  BridgeRunoutState,
  BridgeSlotList,
  PrinterSnapshot,
} from '../../shared/bridge';
import type {
  AirductMode,
  BridgeJobMove,
  BridgePrintOutcome,
  Heater,
  PlateType,
  SpeedLevel,
} from '../../shared/printer';
import { useT } from '../i18n';
import {
  bridgeActionErrorMessage,
  partitionBridgeJobs,
  queuePollInterval,
  queuePollStopped,
  releaseRefusal,
  withJob,
} from '../lib/bridgeQueue';
import { freshPlugForNav, plugPollInterval, printerPoweredOff } from '../lib/plug';
import { otherJobReleased } from '../lib/powerOffAfter';
import { startPrinterLive, type LiveState } from '../lib/printerLive';
import { printerPollInterval, PRINTER_POLL_MS, statusFromPrinter, type PollPolicy } from '../lib/printer';
import type { ExtendedCommand } from '../lib/extendedControl';
import type { PrinterCommand } from '../lib/printerControls';
import { isSlotsAwaitedError, replaceSlot, slotsPollInterval } from '../lib/slots';
import { toast } from '../lib/toast';
import {
  bridgeApi,
  BRIDGE_READ_RETRY_DELAY_MS,
  bridgeStatus,
  isBridgeRunoutState,
  retryBridgeRead,
  type BridgeStatus,
  type JobUpload,
  type SlotAddress,
  type UploadProgress,
} from './bridge';
import { useCurrentUser } from './queries';

export const bridgeKeys = {
  all: ['bridge'] as const,
  health: (revision: number) => ['bridge', 'health', revision] as const,
  printer: (revision: number) => ['bridge', 'printer', revision] as const,
  queue: (revision: number) => ['bridge', 'queue', revision] as const,
  // lib/bridgeSpoolHint.ts refreshes these two by their first two parts (SPOOL_HINT_KEYS).
  slots: (revision: number) => ['bridge', 'slots', revision] as const,
  spools: (revision: number) => ['bridge', 'spools', revision] as const,
  plug: (revision: number) => ['bridge', 'plug', revision] as const,
  runout: (revision: number) => ['bridge', 'runout', revision] as const,
};

/** How often the status light asks the bridge while the app is open. */
const HEALTH_REFRESH_MS = 60_000;

function subscribe(listener: () => void) {
  const unsubscribe = subscribeBridgeSettings(listener);
  // Another tab of the app saved or removed the settings.
  const onStorage = (event: StorageEvent) => bridgeSettingsChangedElsewhere(event.key);
  window.addEventListener('storage', onStorage);
  return () => {
    unsubscribe();
    window.removeEventListener('storage', onStorage);
  };
}

/** The bridge settings of the signed-in admin on this device; `null` for everybody else and when there are none. */
export function useBridgeSettings() {
  const user = useCurrentUser();
  const revision = useSyncExternalStore(subscribe, bridgeSettingsRevision, () => 0);
  const userId = user?.role === 'admin' ? user.id : null;
  // Read again after every save or removal (`revision`).
  const settings = useMemo(() => (userId === null ? null : loadBridgeSettings(userId)), [userId, revision]);
  const save = useCallback(
    (next: BridgeSettings) => userId !== null && saveBridgeSettings(userId, next),
    [userId],
  );
  return { settings, revision, save, remove: forgetBridgeSettings };
}

/**
 * Health check of the bridge for the status light, every minute while the app is open. The key carries the
 * revision of the settings (a counter), so a change starts a fresh check with the new ones.
 */
export function useBridgeHealth(settings: BridgeSettings | null, revision: number) {
  return useQuery({
    queryKey: bridgeKeys.health(revision),
    queryFn: ({ signal }) => {
      if (!settings) throw new Error('bridge not configured');
      return bridgeApi.health(settings, { signal });
    },
    enabled: settings !== null,
    refetchInterval: HEALTH_REFRESH_MS,
    staleTime: 30_000,
    retry: retryBridgeRead,
    retryDelay: BRIDGE_READ_RETRY_DELAY_MS,
    // The bridge is not behind the service worker: offline it is simply unreachable.
    networkMode: 'always',
  });
}

function subscribeVisibility(listener: () => void) {
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
}

/** Whether the page is visible (not a hidden tab, not a locked phone). */
export function useDocumentVisible(): boolean {
  return useSyncExternalStore(
    subscribeVisibility,
    () => document.visibilityState === 'visible',
    () => true,
  );
}

// --- The live connection (WebSocket) --------------------------------------------------------------------------

// One connection at most (the printer view opens it). Its state is shared, so that the printer's navigation entry,
// which asks the same query, stops polling while the socket delivers.
let liveState: LiveState = 'off';
const liveListeners = new Set<() => void>();

function setLiveState(next: LiveState) {
  if (next === liveState) return;
  liveState = next;
  liveListeners.forEach((listener) => listener());
}

function subscribeLive(listener: () => void) {
  liveListeners.add(listener);
  return () => {
    liveListeners.delete(listener);
  };
}

// Messages of the live connection that the printer view does not read itself (`slicing`): a view subscribes while it
// is open and checks them itself, so that their code stays in its own chunk.
type LiveMessageListener = (type: string, message: Record<string, unknown>) => void;
const liveMessageListeners = new Set<LiveMessageListener>();

/** Hears every other message of the live connection while it is open (`useBridgePrinterLive` opens it). */
export function subscribeLiveMessages(listener: LiveMessageListener): () => void {
  liveMessageListeners.add(listener);
  return () => {
    liveMessageListeners.delete(listener);
  };
}

/** The state of the live connection: `live` while it delivers, everything else means polling. */
export function usePrinterLiveState(): LiveState {
  return useSyncExternalStore(
    subscribeLive,
    () => liveState,
    () => 'off',
  );
}

/**
 * Keeps the live connection of the printer view (lib/printerLive.ts) open while the page is visible: every snapshot
 * it delivers goes into the query of `useBridgePrinter`, which polls only while the connection is not `live`. A
 * hidden page closes it and opens a new one (with a new ticket) when shown again.
 */
export function useBridgePrinterLive(settings: BridgeSettings | null, revision: number): LiveState {
  const queryClient = useQueryClient();
  const visible = useDocumentVisible();
  useEffect(() => {
    if (settings === null || !visible) return;
    let previous: LiveState = 'off';
    const live = startPrinterLive({
      url: settings.url,
      fetchTicket: async (signal) => (await bridgeApi.liveTicket(settings, { signal })).ticket,
      onSnapshot: (snapshot) => queryClient.setQueryData(bridgeKeys.printer(revision), snapshot),
      onSlots: (list) => queryClient.setQueryData<BridgeSlotList>(bridgeKeys.slots(revision), list),
      onPlug: (plug) => queryClient.setQueryData<BridgePlugStatus>(bridgeKeys.plug(revision), plug),
      onOther: (type, message) => liveMessageListeners.forEach((listener) => listener(type, message)),
      onState: (state) => {
        setLiveState(state);
        // The socket was the data path: ask once now instead of waiting for the next poll. After a refused token
        // or a snapshot this app cannot read the call shows the same error as always.
        if (previous === 'live' || state === 'stopped') {
          void queryClient.invalidateQueries({ queryKey: bridgeKeys.printer(revision) });
        }
        previous = state;
      },
    });
    return () => {
      live.stop();
      setLiveState('off');
    };
  }, [settings, revision, visible, queryClient]);
  return usePrinterLiveState();
}

/** The printer view: every 5 s while visible, every minute in a hidden tab. */
export const PRINTER_PAGE_POLL: PollPolicy = { every: PRINTER_POLL_MS.page, inBackground: true };
/** The navigation entry: every 30 s while visible, not at all in a hidden tab. */
export const PRINTER_NAV_POLL: PollPolicy = { every: PRINTER_POLL_MS.nav, inBackground: false };

/**
 * The printer snapshot of the bridge, polled while the live connection of `useBridgePrinterLive` does not deliver.
 * Several components may ask with different policies: they share one query, and the fastest decides how often it is
 * fetched. The interval follows the visibility of the page and the last answer (lib/printer.ts,
 * `printerPollInterval`); a failed call keeps the last snapshot in `data`.
 */
export function useBridgePrinter(
  settings: BridgeSettings | null,
  revision: number,
  policy: PollPolicy = PRINTER_PAGE_POLL,
) {
  const visible = useDocumentVisible();
  const live = usePrinterLiveState() === 'live';
  return useQuery({
    queryKey: bridgeKeys.printer(revision),
    queryFn: ({ signal }) => {
      if (!settings) throw new Error('bridge not configured');
      return bridgeApi.printer(settings, { signal });
    },
    enabled: settings !== null,
    // The socket delivers while it is live: polling is the fallback only.
    refetchInterval: (query) =>
      live
        ? false
        : printerPollInterval({ visible, snapshot: query.state.data, error: query.state.error }, policy),
    refetchIntervalInBackground: policy.inBackground,
    staleTime: 2_000,
    retry: retryBridgeRead,
    retryDelay: BRIDGE_READ_RETRY_DELAY_MS,
    networkMode: 'always',
  });
}

/**
 * For the printer's navigation entry: the bridge's status and the latest snapshot. The status comes from the printer
 * snapshot once it has been asked (it is fetched more often and also tells a refused admin token apart), before
 * that from the health check.
 */
export function usePrinterNav(): {
  status: BridgeStatus;
  snapshot: PrinterSnapshot | undefined;
  /** The smart plug says the printer has no power (as the printer view last read it: no polling of its own). */
  poweredOff: boolean;
} {
  const { settings, revision } = useBridgeSettings();
  const health = useBridgeHealth(settings, revision);
  const printer = useBridgePrinter(settings, revision, PRINTER_NAV_POLL);
  const queryClient = useQueryClient();
  // Read from the cache without an observer: the entry does not poll the plug. "Off" counts only while the printer
  // is out of reach, and only from an answer of the last minute (after leaving the printer view it ages).
  const plug = useSyncExternalStore(
    useCallback((listener: () => void) => queryClient.getQueryCache().subscribe(listener), [queryClient]),
    () => {
      const query = queryClient.getQueryState<BridgePlugStatus>(bridgeKeys.plug(revision));
      return freshPlugForNav(query?.data, query?.dataUpdatedAt ?? 0, Date.now());
    },
    () => undefined,
  );
  const configured = settings !== null;
  const status =
    printer.data !== undefined || printer.error
      ? statusFromPrinter(configured, printer.data, printer.error)
      : bridgeStatus(configured, health.data, health.error);
  const poweredOff = printer.data !== undefined && printerPoweredOff(plug, printer.data.connection.reachable);
  return { status, snapshot: printer.data, poweredOff };
}

/**
 * Bridge machine queue (`GET /api/queue`): polls every 3 s while the page is visible and `active` is true, stops
 * when hidden, and backs off on transient errors. Refetches immediately after every queue or plate action.
 */
export function useBridgeQueue(settings: BridgeSettings | null, revision: number, active = true) {
  const visible = useDocumentVisible();
  return useQuery({
    queryKey: bridgeKeys.queue(revision),
    queryFn: ({ signal }) => {
      if (!settings) throw new Error('bridge not configured');
      return bridgeApi.queue(settings, { signal });
    },
    enabled: settings !== null && active,
    refetchInterval: (query) => queuePollInterval({ visible: visible && active, error: query.state.error }),
    refetchIntervalInBackground: false,
    staleTime: 1_500,
    retry: retryBridgeRead,
    retryDelay: BRIDGE_READ_RETRY_DELAY_MS,
    networkMode: 'always',
  });
}

/** The status tab's poll of the queue for the active job's switch "power off after the print": people change it. */
export const ACTIVE_JOB_POLL_MS = 30_000;

/**
 * The bridge's active job for the status tab (its switch "power off after the print", AP-44), and whether another
 * job is released to follow it (the switch then says the off is skipped): the queue's query,
 * polled every 30 s only while `enabled` (a plug, a printer at work) and visible – the queue tab polls the same query
 * faster, and a change made here goes into it at once. Stops for good after an error that a poll does not cure.
 */
export function useBridgeActiveJob(settings: BridgeSettings | null, revision: number, enabled: boolean) {
  const visible = useDocumentVisible();
  return useQuery({
    queryKey: bridgeKeys.queue(revision),
    queryFn: ({ signal }) => {
      if (!settings) throw new Error('bridge not configured');
      return bridgeApi.queue(settings, { signal });
    },
    enabled: settings !== null && enabled,
    refetchInterval: (query) =>
      visible && enabled && !queuePollStopped(query.state.error) ? ACTIVE_JOB_POLL_MS : false,
    refetchIntervalInBackground: false,
    staleTime: 1_500,
    retry: retryBridgeRead,
    retryDelay: BRIDGE_READ_RETRY_DELAY_MS,
    networkMode: 'always',
    select: (overview) => {
      const { active } = partitionBridgeJobs(overview.jobs);
      return { job: active, othersReleased: active ? otherJobReleased(overview.jobs, active) : false };
    },
  });
}

/**
 * Mutations for the bridge's machine queue and plate clearance. Queue and printer are fetched again after every
 * action, also a refused one: a 409 may have changed the job's pre-flight, and a 404 means the job is gone. The
 * callers show the bridge's message themselves, so the app-wide mutation toast stays off (it would repeat it).
 */
export function useBridgeQueueActions(settings: BridgeSettings | null, revision: number) {
  const queryClient = useQueryClient();

  const invalidate = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: bridgeKeys.queue(revision) }),
      queryClient.invalidateQueries({ queryKey: bridgeKeys.printer(revision) }),
    ]);
  }, [queryClient, revision]);
  const onSettled = () => void invalidate();

  const requireSettings = () => {
    if (!settings) throw new Error('bridge not configured');
    return settings;
  };

  const confirmPlate = useMutation({
    meta: { errorToast: false },
    mutationFn: (outcome?: BridgePrintOutcome) => bridgeApi.confirmPlate(requireSettings(), outcome),
    onSettled,
  });

  const setPlateType = useMutation({
    meta: { errorToast: false },
    mutationFn: (type: PlateType | null) => bridgeApi.setPlateType(requireSettings(), type),
    onSettled,
  });

  const releaseJob = useMutation({
    meta: { errorToast: false },
    // `fingerprint`: the job's `preflight_fingerprint` from the same object the card or the sheet showed;
    // `powerOffAfter`: the switch "power off after the print" when the sheet showed it (left out: unchanged);
    // `acknowledgeRunout`: the run-out prompt (`false` first, `true` once the person confirmed it).
    mutationFn: ({
      id,
      fingerprint,
      powerOffAfter,
      acknowledgeRunout,
    }: {
      id: number;
      fingerprint: string | undefined;
      powerOffAfter?: boolean;
      acknowledgeRunout?: boolean;
    }) => bridgeApi.releaseJob(requireSettings(), id, fingerprint, { powerOffAfter, acknowledgeRunout }),
    // The bridge refused because its fresh pre-flight changed: show that job at once (new chips, warnings and value),
    // before the queue is fetched again; a poll on its way with the old job is dropped.
    onError: async (error) => {
      const refusal = releaseRefusal(error);
      if (refusal.kind !== 'changed') return;
      await queryClient.cancelQueries({ queryKey: bridgeKeys.queue(revision) });
      queryClient.setQueryData<BridgeQueueOverview>(bridgeKeys.queue(revision), (old) =>
        old ? withJob(old, refusal.job) : old,
      );
    },
    onSettled,
  });

  const holdJob = useMutation({
    meta: { errorToast: false },
    mutationFn: (id: number) => bridgeApi.holdJob(requireSettings(), id),
    onSettled,
  });

  const cancelJob = useMutation({
    meta: { errorToast: false },
    mutationFn: (id: number) => bridgeApi.cancelJob(requireSettings(), id),
    onSettled,
  });

  const requeueJob = useMutation({
    meta: { errorToast: false },
    mutationFn: (id: number) => bridgeApi.requeueJob(requireSettings(), id),
    onSettled,
  });

  const moveJob = useMutation({
    meta: { errorToast: false },
    mutationFn: ({ id, to }: { id: number; to: BridgeJobMove }) =>
      bridgeApi.moveJob(requireSettings(), id, to),
    onSettled,
  });

  const deleteJob = useMutation({
    meta: { errorToast: false },
    mutationFn: (id: number) => bridgeApi.deleteJob(requireSettings(), id),
    onSettled,
  });

  const checkJobPreflight = useMutation({
    meta: { errorToast: false },
    mutationFn: (id: number) => bridgeApi.checkJobPreflight(requireSettings(), id),
    onSettled,
  });

  const takeJobSpool = useMutation({
    meta: { errorToast: false },
    mutationFn: ({ id, filamentId, spoolId }: { id: number; filamentId: number; spoolId: number }) =>
      bridgeApi.takeJobSpool(requireSettings(), id, { filamentId, spoolId }),
    // The answer is the job as it is now: shown at once, before the queue is fetched again.
    onSuccess: async (job) => {
      await queryClient.cancelQueries({ queryKey: bridgeKeys.queue(revision) });
      queryClient.setQueryData<BridgeQueueOverview>(bridgeKeys.queue(revision), (old) =>
        old ? withJob(old, job) : old,
      );
    },
    onSettled,
  });

  return {
    confirmPlate,
    setPlateType,
    takeJobSpool,
    releaseJob,
    holdJob,
    cancelJob,
    requeueJob,
    moveJob,
    deleteJob,
    checkJobPreflight,
  };
}

export interface BridgeUploadVariables extends JobUpload {
  onProgress?: (progress: UploadProgress) => void;
  onSent?: () => void;
  signal?: AbortSignal;
}

/**
 * Uploading a sliced file into the queue (`POST /api/jobs`) from this browser straight to the bridge. The queue is
 * fetched again after it, also after a refusal, and the mutation ends only once it is: the new job is in the list
 * when the sheet closes. The caller shows the bridge's message; the app-wide mutation toast stays off.
 */
export function useBridgeUpload(settings: BridgeSettings | null, revision: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['bridge', 'action', 'upload'],
    meta: { errorToast: false },
    mutationFn: ({ onProgress, onSent, signal, ...upload }: BridgeUploadVariables) => {
      if (!settings) throw new Error('bridge not configured');
      return bridgeApi.uploadJob(settings, upload, { onProgress, onSent, signal });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: bridgeKeys.queue(revision) }),
  });
}

/** Keys of the printer actions, so that every component sees one that runs (`useIsMutating`). */
const printerActionKeys = {
  ignoreWarning: ['bridge', 'action', 'ignore-warning'] as const,
  detectPlate: ['bridge', 'action', 'detect-plate'] as const,
};

/**
 * Printer actions: let the printer go on after a plate warning pause (`POST /api/printer/ignore`, the printer view)
 * and scan the plate with the printer's camera (`POST /api/plate/detect`, the plate card). Printer and queue are
 * fetched again after each, also a refused one: the snapshot carries `print_error` and the detected plate, the
 * queue the plate type a scan may have set. `ignoring` and `detecting` also count an action started by a component
 * that is gone meanwhile (the other tab): a scan takes up to a minute and a half, and the bridge refuses a second
 * command while one runs.
 */
export function useBridgePrinterActions(settings: BridgeSettings | null, revision: number) {
  const queryClient = useQueryClient();

  const invalidate = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: bridgeKeys.printer(revision) }),
      queryClient.invalidateQueries({ queryKey: bridgeKeys.queue(revision) }),
    ]);
  }, [queryClient, revision]);
  const onSettled = () => void invalidate();

  const requireSettings = () => {
    if (!settings) throw new Error('bridge not configured');
    return settings;
  };

  const ignoreWarning = useMutation({
    mutationKey: printerActionKeys.ignoreWarning,
    // The caller shows the bridge's message itself; the app-wide mutation toast would repeat it.
    meta: { errorToast: false },
    mutationFn: () => bridgeApi.ignorePrinterWarning(requireSettings()),
    onSettled,
  });

  const detectPlate = useMutation({
    mutationKey: printerActionKeys.detectPlate,
    meta: { errorToast: false },
    mutationFn: () => bridgeApi.detectPlate(requireSettings()),
    onSettled,
  });

  const ignoring = useIsMutating({ mutationKey: printerActionKeys.ignoreWarning }) > 0;
  const detecting = useIsMutating({ mutationKey: printerActionKeys.detectPlate }) > 0;
  /** A command of the printer controls is on its way: the bridge takes one command at a time. */
  const controlling = useIsMutating({ mutationKey: CONTROL_KEY }) > 0;

  return { ignoreWarning, detectPlate, ignoring, detecting, controlling };
}

// --- Printer controls: pause, resume, stop, speed, light (`app-printer-controls`) -------------------------------

const CONTROL_KEY = ['bridge', 'control'] as const;
const controlKey = (command: PrinterCommand | ExtendedCommand) => [...CONTROL_KEY, command] as const;

/**
 * The commands of the printer view. The bridge answers once a report of the printer shows the change; the mutation
 * then ends only after printer and queue were fetched again (a stop also ends a job of the queue), so a command counts
 * as done when the snapshot shows it – nothing is shown before (no optimistic state). `busy`: a command, a plate
 * warning being ignored or a plate scan is on its way (one at a time, also across components). `bridgeAnswers`: the
 * last call for the snapshot went through (read from the shared query, without polling of its own). The caller
 * shows the bridge's message; the app-wide mutation toast stays off.
 */
export function useBridgePrinterControls(settings: BridgeSettings | null, revision: number) {
  const queryClient = useQueryClient();
  const onSettled = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: bridgeKeys.printer(revision) }),
      queryClient.invalidateQueries({ queryKey: bridgeKeys.queue(revision) }),
    ]);
  const requireSettings = () => {
    if (!settings) throw new Error('bridge not configured');
    return settings;
  };
  const meta = { errorToast: false };

  const pause = useMutation({
    mutationKey: controlKey('pause'),
    meta,
    mutationFn: () => bridgeApi.pausePrint(requireSettings()),
    onSettled,
  });
  const resume = useMutation({
    mutationKey: controlKey('resume'),
    meta,
    mutationFn: () => bridgeApi.resumePrint(requireSettings()),
    onSettled,
  });
  const stop = useMutation({
    mutationKey: controlKey('stop'),
    meta,
    mutationFn: () => bridgeApi.stopPrint(requireSettings()),
    onSettled,
  });
  const speed = useMutation({
    mutationKey: controlKey('speed'),
    meta,
    mutationFn: (level: SpeedLevel) => bridgeApi.setSpeed(requireSettings(), level),
    onSettled,
  });
  const light = useMutation({
    mutationKey: controlKey('light'),
    meta,
    mutationFn: (on: boolean) => bridgeApi.setLight(requireSettings(), on),
    onSettled,
  });

  const commands = useIsMutating({ mutationKey: CONTROL_KEY });
  const ignoring = useIsMutating({ mutationKey: printerActionKeys.ignoreWarning });
  const detecting = useIsMutating({ mutationKey: printerActionKeys.detectPlate });
  // The state of the snapshot query the page polls, read from the cache: no observer, no fetch of its own.
  const snapshotFailed = useSyncExternalStore(
    useCallback((listener: () => void) => queryClient.getQueryCache().subscribe(listener), [queryClient]),
    () => Boolean(queryClient.getQueryState(bridgeKeys.printer(revision))?.error),
    () => false,
  );

  return {
    pause,
    resume,
    stop,
    speed,
    light,
    busy: commands + ignoring + detecting > 0,
    bridgeAnswers: !snapshotFailed,
  };
}

// --- The extended control: temperatures, part cooling fan, loading and unloading a slot (AP-42) -----------------

/**
 * The commands of the extended control (admin token). They share the printer controls' key, so the bridge gets one
 * command at a time and every control of the view waits while one is on its way (`useBridgePrinterControls().busy`).
 * Printer and slots are fetched again afterwards; a load or unload has only begun when the bridge answers, the
 * snapshot shows the change running and its end. The caller shows the bridge's message on a refusal.
 */
export function useBridgeExtendedControls(settings: BridgeSettings | null, revision: number) {
  const queryClient = useQueryClient();
  const onSettled = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: bridgeKeys.printer(revision) }),
      queryClient.invalidateQueries({ queryKey: bridgeKeys.slots(revision) }),
    ]);
  const requireSettings = () => {
    if (!settings) throw new Error('bridge not configured');
    return settings;
  };
  const meta = { errorToast: false };

  const temperature = useMutation({
    mutationKey: controlKey('temperature'),
    meta,
    mutationFn: ({ heater, target }: { heater: Heater; target: number }) =>
      bridgeApi.setTemperature(requireSettings(), heater, target),
    onSettled,
  });
  const fan = useMutation({
    mutationKey: controlKey('fan'),
    meta,
    mutationFn: (percent: number) => bridgeApi.setFan(requireSettings(), percent),
    onSettled,
  });
  const airduct = useMutation({
    mutationKey: controlKey('airduct'),
    meta,
    mutationFn: (mode: AirductMode) => bridgeApi.setAirduct(requireSettings(), mode),
    onSettled,
  });
  const load = useMutation({
    mutationKey: controlKey('load'),
    meta,
    mutationFn: (slot: SlotAddress) => bridgeApi.loadFilament(requireSettings(), slot),
    onSettled,
  });
  const unload = useMutation({
    mutationKey: controlKey('unload'),
    meta,
    mutationFn: () => bridgeApi.unloadFilament(requireSettings()),
    onSettled,
  });

  return { temperature, fan, airduct, load, unload };
}

// --- The spools in the AMS slots (AP-33) -------------------------------------------------------------------------

/**
 * The spools in the slots (`GET /api/slots`). The live connection writes every `slots` message (a change of an
 * assignment) into this query; what the printer reports (present, reading, feeding) changes without one, so the
 * query is fetched again whenever `traySignature` (lib/slots.ts, from the snapshot) changes, and polled slowly
 * besides (`slotsPollInterval`). A bridge without the slot API (404) or a refused token stops the polling.
 */
export function useBridgeSlots(settings: BridgeSettings | null, revision: number, traySignature: string) {
  const queryClient = useQueryClient();
  const visible = useDocumentVisible();
  const live = usePrinterLiveState() === 'live';
  useEffect(() => {
    if (settings === null || traySignature === '') return;
    void queryClient.invalidateQueries({ queryKey: bridgeKeys.slots(revision) });
  }, [settings, revision, traySignature, queryClient]);
  return useQuery({
    queryKey: bridgeKeys.slots(revision),
    queryFn: ({ signal }) => {
      if (!settings) throw new Error('bridge not configured');
      return bridgeApi.slots(settings, { signal });
    },
    enabled: settings !== null,
    refetchInterval: (query) => slotsPollInterval({ visible, live, error: query.state.error }),
    refetchIntervalInBackground: false,
    staleTime: 2_000,
    retry: retryBridgeRead,
    retryDelay: BRIDGE_READ_RETRY_DELAY_MS,
    networkMode: 'always',
  });
}

/** The bridge's copy of the app's spools for the spool picker, fetched while `enabled` (the picker is open). */
export function useBridgeSpools(settings: BridgeSettings | null, revision: number, enabled: boolean) {
  return useQuery({
    queryKey: bridgeKeys.spools(revision),
    queryFn: ({ signal }) => {
      if (!settings) throw new Error('bridge not configured');
      return bridgeApi.spools(settings, '', { signal });
    },
    enabled: settings !== null && enabled,
    staleTime: 15_000,
    retry: retryBridgeRead,
    retryDelay: BRIDGE_READ_RETRY_DELAY_MS,
    networkMode: 'always',
  });
}

/**
 * Assigning, removing and linking. The slots are fetched again after every action, also a refused one (the slot may
 * have changed meanwhile); a successful assignment or removal goes into the list at once. Every failure shows once
 * as a toast with the bridge's message, from the mutation itself, so also when the sheet is closed or gone; the
 * app-wide mutation toast stays off (it would repeat it, with the raw error text).
 */
export function useBridgeSlotActions(settings: BridgeSettings | null, revision: number) {
  const queryClient = useQueryClient();
  const t = useT();
  const requireSettings = () => {
    if (!settings) throw new Error('bridge not configured');
    return settings;
  };
  const put = (slot: BridgeSlot) =>
    queryClient.setQueryData<BridgeSlotList>(bridgeKeys.slots(revision), (old) =>
      old ? { ...old, slots: replaceSlot(old.slots, slot) } : old,
    );
  const onSettled = () => void queryClient.invalidateQueries({ queryKey: bridgeKeys.slots(revision) });
  // In the mutation's options, not in `mutate(…)`: those run only while the calling component is mounted. The bridge
  // waiting for the slot values after a connect is a passing hint, not an error.
  const onError = (error: unknown) => {
    const message = bridgeActionErrorMessage(error, t, window.location.origin);
    if (isSlotsAwaitedError(error)) toast.info(message);
    else toast.error(message);
  };

  const assign = useMutation({
    meta: { errorToast: false },
    mutationFn: ({ slot, spoolId }: { slot: SlotAddress; spoolId: number }) =>
      bridgeApi.assignSlot(requireSettings(), slot, spoolId),
    onSuccess: (result) => put(result.slot),
    onError,
    onSettled,
  });

  const release = useMutation({
    meta: { errorToast: false },
    mutationFn: (slot: SlotAddress) => bridgeApi.releaseSlot(requireSettings(), slot),
    onSuccess: (result) => {
      put(result);
      // The external holder is reset at the printer too (up to about 10 s): a printer that still shows its filament,
      // or could not be reached, is said here, so also when the sheet was closed meanwhile.
      const reset = result.printer_reset?.status;
      if (reset === 'not_confirmed') toast.error(t.slots.removedNotCleared);
      else if (reset === 'not_sent') toast.error(t.slots.removedNotSent);
    },
    onError,
    onSettled,
  });

  const link = useMutation({
    meta: { errorToast: false },
    mutationFn: ({ spoolId, trayUuid }: { spoolId: number; trayUuid: string }) =>
      bridgeApi.linkBambuSpool(requireSettings(), spoolId, trayUuid),
    onError,
    onSettled: () => {
      onSettled();
      void queryClient.invalidateQueries({ queryKey: bridgeKeys.spools(revision) });
    },
  });

  return { assign, release, link };
}

// --- The run-out of the print that runs ---------------------------------------------------------------------------

/**
 * The run-out of the print that runs (`GET /api/runout`), asked while the printer works on one (`working`). The live
 * connection says when it changes (`runout`); it is asked again when that connection opens, since the bridge names only
 * a run-out that is there, and polled while there is none. An older bridge (404) has no such view: nothing shows.
 */
export function useBridgeRunout(settings: BridgeSettings | null, revision: number, working: boolean) {
  const queryClient = useQueryClient();
  const visible = useDocumentVisible();
  const live = usePrinterLiveState() === 'live';
  useEffect(
    () =>
      subscribeLiveMessages((type, message) => {
        if (type !== 'runout' || !isBridgeRunoutState(message)) return;
        queryClient.setQueryData<BridgeRunoutState>(bridgeKeys.runout(revision), { runout: message.runout });
      }),
    [queryClient, revision],
  );
  useEffect(() => {
    if (live) void queryClient.invalidateQueries({ queryKey: bridgeKeys.runout(revision) });
  }, [live, queryClient, revision]);
  const query = useQuery({
    queryKey: bridgeKeys.runout(revision),
    queryFn: ({ signal }) => {
      if (!settings) throw new Error('bridge not configured');
      return bridgeApi.runout(settings, { signal });
    },
    enabled: settings !== null && working,
    refetchInterval: (query) => slotsPollInterval({ visible, live, error: query.state.error }),
    refetchIntervalInBackground: false,
    staleTime: 2_000,
    retry: retryBridgeRead,
    retryDelay: BRIDGE_READ_RETRY_DELAY_MS,
    networkMode: 'always',
  });
  return working ? (query.data?.runout ?? null) : null;
}

/** The answer to "was the spool empty?"; its reply is the run-out as it is then. The caller shows a refusal. */
export function useBridgeRunoutAnswer(settings: BridgeSettings | null, revision: number) {
  const queryClient = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: ({ id, empty }: { id: string; empty: boolean }) => {
      if (!settings) throw new Error('bridge not configured');
      return bridgeApi.answerRunout(settings, id, empty);
    },
    onSuccess: (state) => queryClient.setQueryData<BridgeRunoutState>(bridgeKeys.runout(revision), state),
    onError: () => void queryClient.invalidateQueries({ queryKey: bridgeKeys.runout(revision) }),
  });
}

// --- The printer's smart plug (AP-44) ----------------------------------------------------------------------------

/**
 * The smart plug (`GET /api/plug`). The live connection writes every `plug` message into this query; without it
 * the query is polled as often as the plug reports (`plugPollInterval`). An older bridge without the plug API (404)
 * or a refused token stops the polling; the card then shows nothing.
 */
export function useBridgePlug(settings: BridgeSettings | null, revision: number) {
  const visible = useDocumentVisible();
  const live = usePrinterLiveState() === 'live';
  const query = useQuery({
    queryKey: bridgeKeys.plug(revision),
    queryFn: ({ signal }) => {
      if (!settings) throw new Error('bridge not configured');
      return bridgeApi.plug(settings, { signal });
    },
    enabled: settings !== null,
    refetchInterval: (query) =>
      plugPollInterval({ visible, live, error: query.state.error, configured: query.state.data?.configured }),
    refetchIntervalInBackground: false,
    staleTime: 2_000,
    retry: retryBridgeRead,
    retryDelay: BRIDGE_READ_RETRY_DELAY_MS,
    networkMode: 'always',
  });
  // Kept for the next start: the status block reserves the row of "power off after the print" before the plug answers.
  const configured = query.data?.configured;
  const url = settings?.url;
  useEffect(() => {
    if (url !== undefined && configured !== undefined) rememberBridgeFlag('plug', url, configured);
  }, [url, configured]);
  return query;
}

const PLUG_SWITCH_KEY = ['bridge', 'plug', 'switch'] as const;

/**
 * Switches the plug (`POST /api/plug/switch`). The answer carries the plug as it is then (written into the query);
 * the snapshot is fetched again besides, since the printer goes away or comes back with its power. The caller shows
 * the bridge's message of a refused switch; the app-wide mutation toast stays off. `switching`: a switch is on its
 * way, also from another component (the card and the printer-off state share it).
 */
export function useBridgePlugSwitch(settings: BridgeSettings | null, revision: number) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationKey: PLUG_SWITCH_KEY,
    meta: { errorToast: false },
    mutationFn: (request: BridgePlugSwitchRequest) => {
      if (!settings) throw new Error('bridge not configured');
      return bridgeApi.switchPlug(settings, request);
    },
    onSuccess: (result) => queryClient.setQueryData<BridgePlugStatus>(bridgeKeys.plug(revision), result.plug),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: bridgeKeys.plug(revision) }),
        queryClient.invalidateQueries({ queryKey: bridgeKeys.printer(revision) }),
      ]),
  });
  const switching = useIsMutating({ mutationKey: PLUG_SWITCH_KEY }) > 0;
  return { mutation, switching };
}

/**
 * The switch "power off after the print" of one bridge job (`PUT /api/jobs/{id}/power-off-after`), also while it
 * prints. The answer (the job) goes into the queue at once; the queue is fetched again after it, also after a
 * refusal (409: the job has ended). The caller shows the bridge's message; the app-wide mutation toast stays off.
 */
export function useBridgeJobPowerOffAfter(settings: BridgeSettings | null, revision: number) {
  const queryClient = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: ({ id, value }: { id: number; value: boolean }) => {
      if (!settings) throw new Error('bridge not configured');
      return bridgeApi.setJobPowerOffAfter(settings, id, value);
    },
    onSuccess: async (job) => {
      await queryClient.cancelQueries({ queryKey: bridgeKeys.queue(revision) });
      queryClient.setQueryData<BridgeQueueOverview>(bridgeKeys.queue(revision), (old) =>
        old ? withJob(old, job) : old,
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: bridgeKeys.queue(revision) }),
  });
}
