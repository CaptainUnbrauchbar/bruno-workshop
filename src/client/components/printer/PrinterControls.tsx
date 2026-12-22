// Pause, resume, stop, the speed level and the chamber light in the printer view (to-do `app-printer-controls`).
// Each control is enabled only when the bridge would take the command (client/lib/printerControls.ts); a command
// counts as done when the snapshot shows it – the buttons follow the snapshot, never a guess – and a refusal or a
// timeout (504) shows the bridge's own message. Stop asks first and names the print (a job of the bridge's queue by
// its file, as the queue tab shows it). One command at a time, also against “Ignore issue” of a plate warning, which
// stays in the job card's notice (resume here lets the printer check the plate again); the queue tab keeps the
// cancel of its active job.

import { Lightbulb, LightbulbOff, LoaderCircle } from 'lucide-react';
import { useRef, useState } from 'react';
import type { PrinterSnapshot } from '../../../shared/bridge';
import { SPEED_LEVELS, type SpeedLevel } from '../../../shared/printer';
import { useBridgePrinterControls, useBridgeQueue } from '../../api/bridgeQueries';
import { useT } from '../../i18n';
import type { BridgeSettings } from '../../lib/bridge';
import { bridgeActionErrorMessage } from '../../lib/bridgeQueue';
import { cn } from '../../lib/cn';
import { nextLight, printerControlState, printName } from '../../lib/printerControls';
import { toast } from '../../lib/toast';
import { ConfirmDialog } from '../ConfirmDialog';

interface PrinterControlsProps {
  snapshot: PrinterSnapshot;
  settings: BridgeSettings;
  revision: number;
  /** Why the bridge would refuse a resume now (the slot that ran out is empty), or `null`. */
  resumeBlocked?: string | null;
  /** The resume is the next step: the spool that was missing is in. */
  resumeNext?: boolean;
}

export function PrinterControls({
  snapshot,
  settings,
  revision,
  resumeBlocked = null,
  resumeNext = false,
}: PrinterControlsProps) {
  const t = useT();
  const c = t.printerControls;
  const controls = useBridgePrinterControls(settings, revision);
  const state = printerControlState(snapshot, { bridgeAnswers: controls.bridgeAnswers, busy: controls.busy });
  const [stopAsked, setStopAsked] = useState(false);
  // Set before the first await: two clicks in the same task (before React disables the buttons) send one command.
  const sending = useRef(false);
  // The queue names a job of the bridge as the queue tab does, matched by the job id in the printer's file name
  // (`printName`: never another job, also from older queue data); fetched only while the stop is being asked.
  const queue = useBridgeQueue(settings, revision, stopAsked);

  const run = async (work: () => Promise<unknown>, done: string): Promise<boolean> => {
    if (sending.current) return false;
    sending.current = true;
    try {
      await work();
      toast.success(done);
      return true;
    } catch (err) {
      toast.error(bridgeActionErrorMessage(err, t, window.location.origin));
      return false;
    } finally {
      sending.current = false;
    }
  };

  const setSpeed = (level: SpeedLevel) => {
    if (level === state.speedLevel) return;
    void run(() => controls.speed.mutateAsync(level), c.toasts.speed(c.speed[level]));
  };

  const switchLight = () => {
    const on = nextLight(state.chamberLight);
    void run(() => controls.light.mutateAsync(on), on ? c.toasts.lightOn : c.toasts.lightOff);
  };

  const stop = async () => {
    if (await run(() => controls.stop.mutateAsync(), c.toasts.stopped)) setStopAsked(false);
  };

  const showLight = state.chamberLight !== undefined;
  const showSpeed = state.print && state.speedLevel !== undefined;
  if (!state.print && !showLight) return null;

  const stopping = controls.stop.isPending;
  const lightButton = showLight && (
    <button
      type="button"
      className={cn(
        'btn btn-icon shrink-0',
        state.chamberLight === true
          ? 'bg-accent-soft text-accent-ink hover:bg-(--accent-soft-hover)'
          : 'btn-secondary',
      )}
      disabled={!state.enabled.light}
      aria-pressed={state.chamberLight ?? undefined}
      aria-label={
        state.chamberLight === true ? c.lightOn : state.chamberLight === false ? c.lightOff : c.lightUnknown
      }
      title={
        state.chamberLight === true ? c.lightOn : state.chamberLight === false ? c.lightOff : c.lightUnknown
      }
      onClick={switchLight}
    >
      {controls.light.isPending ? (
        <LoaderCircle className="size-4 animate-spin" aria-hidden />
      ) : state.chamberLight === false ? (
        <LightbulbOff className="size-[18px] text-muted" aria-hidden />
      ) : (
        <Lightbulb className={cn('size-[18px]', state.chamberLight !== true && 'text-muted')} aria-hidden />
      )}
    </button>
  );

  return (
    <div role="group" aria-label={c.label} className="flex flex-col gap-2.5">
      {state.print ? (
        <div className="grid grid-cols-[1fr_1fr_auto] gap-2 sm:flex sm:items-center">
          {state.paused ? (
            <button
              type="button"
              className={cn('btn', resumeNext ? 'btn-primary' : 'btn-secondary')}
              disabled={!state.enabled.resume || resumeBlocked !== null}
              onClick={() => void run(() => controls.resume.mutateAsync(), c.toasts.resumed)}
            >
              {controls.resume.isPending && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
              {controls.resume.isPending ? c.resuming : c.resume}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!state.enabled.pause}
              onClick={() => void run(() => controls.pause.mutateAsync(), c.toasts.paused)}
            >
              {controls.pause.isPending && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
              {controls.pause.isPending ? c.pausing : c.pause}
            </button>
          )}
          <button
            type="button"
            className="btn btn-danger-line"
            disabled={!state.enabled.stop}
            onClick={() => setStopAsked(true)}
          >
            {stopping && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
            {stopping ? c.stopping : c.stop}
          </button>
          <span className="contents sm:ml-auto sm:block">{lightButton}</span>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <span className="lbl">{c.light}</span>
          {lightButton}
        </div>
      )}
      {showSpeed && (
        <div role="group" aria-label={c.speedLabel} className="seg grid grid-cols-4 gap-0.5 p-[3px]">
          {SPEED_LEVELS.map((level) => {
            const selected = state.speedLevel === level;
            const pending = controls.speed.isPending && controls.speed.variables === level;
            return (
              <button
                key={level}
                type="button"
                className={cn(
                  'btn btn-sm min-h-11 px-2 text-xs sm:px-3',
                  selected ? 'seg-item-active' : 'seg-item hover:bg-surface/60',
                )}
                aria-pressed={selected}
                disabled={!state.enabled.speed}
                onClick={() => setSpeed(level)}
              >
                {pending && <LoaderCircle className="size-3.5 animate-spin" aria-hidden />}
                {c.speed[level]}
              </button>
            );
          })}
        </div>
      )}
      {!state.blocked && state.paused && resumeBlocked !== null && (
        <p className="muted m-0 text-xs">{resumeBlocked}</p>
      )}
      {state.blocked && <p className="muted m-0 text-xs">{c.blocked[state.blocked]}</p>}

      <ConfirmDialog
        open={stopAsked && (state.print || stopping)}
        title={c.stopTitle}
        message={c.stopText(printName(snapshot, queue.data?.jobs) ?? t.printer.jobUnnamed)}
        confirmLabel={c.stopSubmit}
        tone="danger"
        pending={stopping}
        onConfirm={() => void stop()}
        onClose={() => !stopping && setStopAsked(false)}
      />
    </div>
  );
}
