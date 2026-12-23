// Bridge machine print queue view (AP-26 + to-do `plate-type-in-app`): plate card + clearance confirmation,
// active print job, ordered queued jobs with the upload of a sliced file (`app-upload-to-bridge`), and collapsed
// finished/cancelled jobs. Never starts a print directly – admins release jobs and confirm plate clearance; the
// bridge decides when to start.

import { ChevronDown, ChevronRight, Layers, LoaderCircle, ServerOff } from 'lucide-react';
import { useRef, useState } from 'react';
import type { BridgeJob, BridgeRunoutForecast, PrinterSnapshot } from '../../../shared/bridge';
import type { BridgeJobMove, BridgePrintOutcome, PlateType } from '../../../shared/printer';
import { BridgeError, describeBridgeError } from '../../api/bridge';
import { useBridgePrinterActions, useBridgeQueue, useBridgeQueueActions } from '../../api/bridgeQueries';
import { useT } from '../../i18n';
import type { BridgeSettings } from '../../lib/bridge';
import {
  bridgeActionErrorMessage,
  cancelDialogTexts,
  cancelToast,
  endedJobsCount,
  jobWaitingForPlate,
  partitionBridgeJobs,
  plateTypeLabel,
  queuePollStopped,
  releaseRefusal,
  withBusyJob,
  type SpoolTake,
} from '../../lib/bridgeQueue';

/** The notes without the one of `id` (the same map when it has none). */
const withoutNote = (notes: ReadonlyMap<number, string>, id: number): ReadonlyMap<number, string> => {
  if (!notes.has(id)) return notes;
  const next = new Map(notes);
  next.delete(id);
  return next;
};
import { formatClock, formatNumber } from '../../lib/format';
import { otherJobReleased } from '../../lib/powerOffAfter';
import {
  confirmPlateAndStart,
  RELEASE_CANCELLED,
  type ConfirmAndStartResult,
} from '../../lib/plateConfirmStart';
import { detectResultToast } from '../../lib/plateDetection';
import { releaseWithRunoutPrompt } from '../../lib/runoutPrompt';
import { toast } from '../../lib/toast';
import { ConfirmDialog } from '../ConfirmDialog';
import { EmptyState } from '../EmptyState';
import { BridgeJobCard } from './BridgeJobCard';
import { BridgePlateCard, type PlateSheetRequest } from './BridgePlateCard';
import { BridgeUploadSheet } from './BridgeUploadSheet';
import { RunoutPrompt, type RunoutPromptState } from './RunoutPrompt';

interface BridgeQueueViewProps {
  settings: BridgeSettings;
  revision: number;
  snapshot: PrinterSnapshot | undefined;
  active: boolean;
  /** The bridge has a smart plug: the job cards and the plate sheet offer "power off after the print". */
  plugConfigured: boolean;
}

export function BridgeQueueView({
  settings,
  revision,
  snapshot,
  active,
  plugConfigured,
}: BridgeQueueViewProps) {
  const t = useT();
  const q = t.bridgeQueue;
  const queue = useBridgeQueue(settings, revision, active);
  const actions = useBridgeQueueActions(settings, revision);
  const printerActions = useBridgePrinterActions(settings, revision);

  const [endedOpen, setEndedOpen] = useState(false);
  const [busyIds, setBusyIds] = useState<ReadonlySet<number>>(() => new Set());
  const markBusy = (id: number, running: boolean) => setBusyIds((busy) => withBusyJob(busy, id, running));
  const [cancelTarget, setCancelTarget] = useState<BridgeJob | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BridgeJob | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  /** Per job: the bridge's words when it refused a release because its pre-flight changed. */
  const [releaseNotes, setReleaseNotes] = useState<ReadonlyMap<number, string>>(() => new Map());
  /** The run-out prompt while it is open (to-do `release-runout-prompt`); its answer resolves the waiting release. */
  const [runoutPrompt, setRunoutPrompt] = useState<RunoutPromptState | null>(null);
  const runoutAnswer = useRef<((confirmed: boolean) => void) | null>(null);
  /** Opens the plate sheet (to-do `release-plate-clearance-prompt`): after a release, or from a card's "Check plate". */
  const [plateSheetRequest, setPlateSheetRequest] = useState<PlateSheetRequest | null>(null);
  const requestPlateSheet = (releasedJobId: number | null) =>
    setPlateSheetRequest((prev) => ({ releasedJobId, n: (prev?.n ?? 0) + 1 }));
  /**
   * Whether a dialog of the plate card is open – its sheet or the plate scan's confirmation (the card says so): a
   * release then never opens the plate sheet over it.
   */
  const plateCardDialogOpen = useRef(false);
  /**
   * What the page shows now, read after a release's awaits (the closure holds what it was at the tap): the live
   * snapshot, and whether a dialog is open – cancel, delete, the run-out prompt, the upload sheet (the plate card's
   * own dialogs in `plateCardDialogOpen`).
   */
  const current = useRef({ snapshot, dialogOpen: false });
  current.current = {
    snapshot,
    dialogOpen: cancelTarget !== null || deleteTarget !== null || runoutPrompt !== null || uploadOpen,
  };

  // Asks the person once more when the bridge expects the release to empty a spool: resolves `true` for "Release
  // anyway" (the release goes again, acknowledged), `false` for Cancel (the job stays on hold).
  const askRunout =
    (action: RunoutPromptState['action']) =>
    (runout: BridgeRunoutForecast[]): Promise<boolean> =>
      new Promise((resolve) => {
        runoutAnswer.current?.(false);
        runoutAnswer.current = resolve;
        setRunoutPrompt({ runout, action });
      });
  const answerRunout = (confirmed: boolean) => {
    const resolve = runoutAnswer.current;
    runoutAnswer.current = null;
    setRunoutPrompt(null);
    resolve?.(confirmed);
  };

  const handleConfirmPlate = async (outcome?: BridgePrintOutcome) => {
    try {
      await actions.confirmPlate.mutateAsync(outcome);
      toast.success(q.plateConfirmed);
    } catch (err) {
      toast.error(bridgeActionErrorMessage(err, t, window.location.origin));
      throw err;
    }
  };

  // Plate clear + start a picked job (`plate-confirm-and-start`): release first, then confirm; a failed confirmation
  // puts the job back on hold. The sheet shows every failure itself; the bridge decides about the start.
  // `powerOffAfter`: the sheet's switch "power off after the print", when it showed one (goes with the release).
  const handleConfirmAndStart = async (
    job: BridgeJob,
    outcome?: BridgePrintOutcome,
    powerOffAfter?: boolean,
  ): Promise<ConfirmAndStartResult> => {
    markBusy(job.id, true);
    try {
      const result = await confirmPlateAndStart(job.id, outcome, {
        // The value of the job the sheet showed: the bridge releases only what the person saw. A job expected to
        // empty a spool asks first; Cancel ends the attempt with nothing released and nothing confirmed.
        release: async (id) => {
          const released = await releaseWithRunoutPrompt(
            (acknowledgeRunout) =>
              actions.releaseJob.mutateAsync({
                id,
                fingerprint: job.preflight_fingerprint,
                powerOffAfter,
                acknowledgeRunout,
              }),
            askRunout('start'),
          );
          return released.released ? released.value : RELEASE_CANCELLED;
        },
        confirm: (chosen) => actions.confirmPlate.mutateAsync(chosen),
        hold: (id) => actions.holdJob.mutateAsync(id),
      });
      if (result.step === 'started') toast.success(q.plateConfirmStarted(job.filename));
      return result;
    } finally {
      markBusy(job.id, false);
    }
  };

  const handleSetPlateType = async (type: PlateType | null) => {
    try {
      await actions.setPlateType.mutateAsync(type);
      toast.success(q.plateTypeSaved(plateTypeLabel(type, t)));
    } catch (err) {
      toast.error(bridgeActionErrorMessage(err, t, window.location.origin));
    }
  };

  // Camera scan of the plate (`plate-detection-pwa`): the bridge sets the plate type when it recognises the marker.
  const handleDetectPlate = async () => {
    try {
      const result = await printerActions.detectPlate.mutateAsync();
      const done = detectResultToast(result, t);
      if (done.recognised) toast.success(done.text);
      else toast.info(done.text);
    } catch (err) {
      toast.error(bridgeActionErrorMessage(err, t, window.location.origin));
    }
  };

  const runJobAction = async (jobId: number, work: () => Promise<unknown>, successToast: string) => {
    setReleaseNotes((notes) => withoutNote(notes, jobId));
    markBusy(jobId, true);
    try {
      await work();
      toast.success(successToast);
    } catch (err) {
      // Every refusal with the bridge's own message, also a 404 (the job is gone; the queue is fetched again).
      toast.error(bridgeActionErrorMessage(err, t, window.location.origin));
    } finally {
      markBusy(jobId, false);
    }
  };

  // A release sends the value of the job object the card was drawn from. When the bridge's fresh pre-flight no longer
  // stands for it, the card shows the job as it is now at once (the mutation puts it into the queue) with the
  // bridge's words as its note, and releasing again sends the new value. A job expected to empty a spool asks first
  // (the run-out prompt): "Release anyway" sends the same release acknowledged, Cancel leaves it on hold. Released
  // while the plate is what its start waits for – the bridge's fresh decision after the release, and the page's live
  // snapshot – the plate sheet opens at once as the plate check, unless another dialog is open (then the toast);
  // "Later" leaves the job released, and its card says that it waits.
  const handleRelease = async (job: BridgeJob) => {
    setReleaseNotes((notes) => withoutNote(notes, job.id));
    markBusy(job.id, true);
    try {
      const released = await releaseWithRunoutPrompt(
        (acknowledgeRunout) =>
          actions.releaseJob.mutateAsync({
            id: job.id,
            fingerprint: job.preflight_fingerprint,
            acknowledgeRunout,
          }),
        askRunout('release'),
      );
      if (released.released) {
        const result = await queue.refetch();
        const fresh = result.isError ? undefined : result.data;
        const now = current.current;
        const waiting = fresh
          ? jobWaitingForPlate(fresh.plate, fresh.decision, fresh.jobs, now.snapshot, t)
          : null;
        if (waiting?.id === job.id && !now.dialogOpen && !plateCardDialogOpen.current)
          requestPlateSheet(job.id);
        else toast.success(q.toasts.released);
      }
    } catch (err) {
      const refusal = releaseRefusal(err);
      if (refusal.kind === 'changed') {
        setReleaseNotes((notes) => new Map(notes).set(job.id, refusal.message));
      } else {
        toast.error(bridgeActionErrorMessage(err, t, window.location.origin));
      }
    } finally {
      markBusy(job.id, false);
    }
  };

  const handleHold = (id: number) => {
    void runJobAction(id, () => actions.holdJob.mutateAsync(id), q.toasts.held);
  };

  const handleRequeue = (id: number) => {
    void runJobAction(id, () => actions.requeueJob.mutateAsync(id), q.toasts.requeued);
  };

  const handleMove = (id: number, to: BridgeJobMove) => {
    void runJobAction(id, () => actions.moveJob.mutateAsync({ id, to }), q.toasts.moved);
  };

  const handleCheckPreflight = (id: number) => {
    void runJobAction(id, () => actions.checkJobPreflight.mutateAsync(id), q.toasts.preflightChecked);
  };

  const handleTakeSpool = (id: number, { filamentId, spoolId }: SpoolTake) => {
    void runJobAction(
      id,
      () => actions.takeJobSpool.mutateAsync({ id, filamentId, spoolId }),
      q.toasts.spoolTaken,
    );
  };

  const confirmCancel = async () => {
    if (!cancelTarget) return;
    const id = cancelTarget.id;
    markBusy(id, true);
    try {
      const result = await actions.cancelJob.mutateAsync(id);
      toast.success(cancelToast(result, t));
      setCancelTarget(null);
    } catch (err) {
      toast.error(bridgeActionErrorMessage(err, t, window.location.origin));
    } finally {
      markBusy(id, false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const id = deleteTarget.id;
    markBusy(id, true);
    try {
      await actions.deleteJob.mutateAsync(id);
      toast.success(q.toasts.deleted);
      setDeleteTarget(null);
    } catch (err) {
      toast.error(bridgeActionErrorMessage(err, t, window.location.origin));
    } finally {
      markBusy(id, false);
    }
  };

  // Initial load without cached data
  if (!queue.data) {
    if (queue.error) {
      if (queue.error instanceof BridgeError && queue.error.status === 404) {
        return (
          <EmptyState icon={ServerOff} title={q.unavailable}>
            {q.unavailableText}
          </EmptyState>
        );
      }
      const errText = describeBridgeError(queue.error, t, window.location.origin);
      return (
        <EmptyState
          icon={ServerOff}
          title={errText.title}
          action={
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void queue.refetch()}
              disabled={queue.isFetching}
            >
              {queue.isFetching && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
              {t.common.retry}
            </button>
          }
        >
          {errText.hints.length > 0 && (
            <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-left">
              {errText.hints.map((hint) => (
                <li key={hint}>{hint}</li>
              ))}
            </ul>
          )}
        </EmptyState>
      );
    }
    return (
      <div className="muted flex min-h-48 items-center justify-center gap-2" role="status">
        <LoaderCircle className="size-5 animate-spin" aria-hidden />
        {q.loading}
      </div>
    );
  }

  const { plate, decision, jobs } = queue.data;
  const { active: activeJob, queued, ended } = partitionBridgeJobs(jobs);
  const endedCount = endedJobsCount(ended.length, queue.data.ended_total);
  const cancelTexts = cancelTarget ? cancelDialogTexts(cancelTarget, t) : null;
  const updatedClock = queue.dataUpdatedAt ? formatClock(new Date(queue.dataUpdatedAt).toISOString()) : null;
  const waitingForPlate = jobWaitingForPlate(plate, decision, jobs, snapshot, t);

  return (
    <div className="flex flex-col gap-4 lg:gap-6">
      {queue.error && updatedClock && (
        <div
          role="status"
          className="rounded-field border border-bad/40 bg-bad-soft px-4 py-3 text-sm text-ink"
        >
          <span className="font-semibold">
            {describeBridgeError(queue.error, t, window.location.origin).title}
          </span>{' '}
          {q.stale(updatedClock)}
          {queuePollStopped(queue.error) && (
            <div className="mt-2">
              <button
                type="button"
                className="btn btn-secondary btn-sm min-h-11"
                onClick={() => void queue.refetch()}
                disabled={queue.isFetching}
              >
                {queue.isFetching && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
                {t.common.retry}
              </button>
            </div>
          )}
        </div>
      )}

      <BridgePlateCard
        plate={plate}
        decision={decision}
        jobs={jobs}
        snapshot={snapshot}
        activeJob={activeJob}
        confirmPending={actions.confirmPlate.isPending}
        plateTypePending={actions.setPlateType.isPending}
        onConfirmPlate={handleConfirmPlate}
        onSetPlateType={handleSetPlateType}
        detectPending={printerActions.detecting}
        onDetectPlate={handleDetectPlate}
        settings={settings}
        revision={revision}
        plugConfigured={plugConfigured}
        onConfirmAndStart={handleConfirmAndStart}
        sheetRequest={plateSheetRequest}
        onDialogOpenChange={(open) => {
          plateCardDialogOpen.current = open;
        }}
      />

      {activeJob && (
        <section className="flex flex-col gap-2.5" aria-labelledby="bridge-queue-active">
          <h2 id="bridge-queue-active" className="section-title">
            {q.sections.active}
          </h2>
          <BridgeJobCard
            job={activeJob}
            queuedCount={queued.length}
            settings={settings}
            revision={revision}
            plugConfigured={plugConfigured}
            othersReleased={otherJobReleased(jobs, activeJob)}
            busy={busyIds.has(activeJob.id)}
            onRelease={(job) => void handleRelease(job)}
            onHold={handleHold}
            onCancel={setCancelTarget}
            onRequeue={handleRequeue}
            onDelete={setDeleteTarget}
            onMove={handleMove}
            onCheckPreflight={handleCheckPreflight}
          />
        </section>
      )}

      <section className="flex flex-col gap-2.5" aria-labelledby="bridge-queue-queued">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <h2 id="bridge-queue-queued" className="section-title">
              {q.sections.queued}
            </h2>
            {queued.length > 0 && <span className="figure lbl">{formatNumber(queued.length)}</span>}
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setUploadOpen(true)}>
            {t.bridgeUpload.open}
          </button>
        </div>
        {queued.length > 0 ? (
          <div className="flex flex-col gap-3">
            {queued.map((job) => (
              <BridgeJobCard
                key={job.id}
                job={job}
                queuedCount={queued.length}
                settings={settings}
                revision={revision}
                plugConfigured={plugConfigured}
                othersReleased={otherJobReleased(jobs, job)}
                busy={busyIds.has(job.id)}
                note={releaseNotes.get(job.id) ?? null}
                onTakeSpool={handleTakeSpool}
                onCheckPlate={waitingForPlate?.id === job.id ? () => requestPlateSheet(null) : undefined}
                onRelease={(job) => void handleRelease(job)}
                onHold={handleHold}
                onCancel={setCancelTarget}
                onRequeue={handleRequeue}
                onDelete={setDeleteTarget}
                onMove={handleMove}
                onCheckPreflight={handleCheckPreflight}
              />
            ))}
          </div>
        ) : (
          !activeJob && (
            <EmptyState icon={Layers} title={q.emptyTitle}>
              {q.emptyText}
            </EmptyState>
          )
        )}
      </section>

      <BridgeUploadSheet
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        settings={settings}
        revision={revision}
      />

      {ended.length > 0 && (
        <section className="flex flex-col gap-2.5" aria-labelledby="bridge-queue-ended-toggle">
          <button
            id="bridge-queue-ended-toggle"
            type="button"
            className="flex min-h-11 items-center justify-between rounded-field bg-surface px-3.5 py-2 text-left inset-ring inset-ring-line transition hover:bg-raised"
            aria-expanded={endedOpen}
            onClick={() => setEndedOpen((open) => !open)}
          >
            <span className="flex items-center gap-2 text-sm font-medium text-ink">
              {endedOpen ? (
                <ChevronDown className="size-4 text-muted" aria-hidden />
              ) : (
                <ChevronRight className="size-4 text-muted" aria-hidden />
              )}
              <span>{q.sections.ended}</span>
            </span>
            <span className="figure lbl">{formatNumber(endedCount.total)}</span>
          </button>
          {endedOpen && (
            <div className="flex flex-col gap-3">
              {endedCount.hidden > 0 && (
                <p className="muted m-0 text-xs">
                  {q.endedNewest(formatNumber(ended.length), formatNumber(endedCount.total))}
                </p>
              )}
              {ended.map((job) => (
                <BridgeJobCard
                  key={job.id}
                  job={job}
                  queuedCount={queued.length}
                  settings={settings}
                  revision={revision}
                  plugConfigured={plugConfigured}
                  busy={busyIds.has(job.id)}
                  onRelease={(job) => void handleRelease(job)}
                  onHold={handleHold}
                  onCancel={setCancelTarget}
                  onRequeue={handleRequeue}
                  onDelete={setDeleteTarget}
                  onMove={handleMove}
                  onCheckPreflight={handleCheckPreflight}
                />
              ))}
            </div>
          )}
        </section>
      )}

      <ConfirmDialog
        open={cancelTarget !== null}
        title={cancelTexts?.title ?? ''}
        message={cancelTexts?.text ?? ''}
        confirmLabel={cancelTexts?.submit ?? ''}
        tone="danger"
        pending={actions.cancelJob.isPending}
        onConfirm={() => void confirmCancel()}
        onClose={() => !actions.cancelJob.isPending && setCancelTarget(null)}
      />

      <RunoutPrompt prompt={runoutPrompt} snapshot={snapshot} onAnswer={answerRunout} />

      <ConfirmDialog
        open={deleteTarget !== null}
        title={q.confirmDeleteTitle}
        message={deleteTarget ? q.confirmDeleteText(deleteTarget.filename) : ''}
        confirmLabel={q.confirmDeleteSubmit}
        tone="danger"
        pending={actions.deleteJob.isPending}
        onConfirm={() => void confirmDelete()}
        onClose={() => !actions.deleteJob.isPending && setDeleteTarget(null)}
      />
    </div>
  );
}
