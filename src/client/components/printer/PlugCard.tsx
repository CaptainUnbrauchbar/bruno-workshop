// The printer's smart plug in the printer view (admins; AP-44): whether it is on, the power now, today's energy, and
// whether the plug can be read at all ("plug offline" when the plug or the MQTT bridge that owns it is down; nothing
// for a bridge without a plug). Switching on takes one confirmation; switching off the double one the phone uses
// for the plate (a warning, a check to tick, then the button), since the admin may be far from the printer – and
// the switch is offered disabled with the bridge's reason while it would refuse. `PrinterOffPanel` stands where
// the camera would be while the plug is off.

import { AlertTriangle, LoaderCircle, Power, XCircle } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import type { BridgePlugStatus } from '../../../shared/bridge';
import type { BridgePlugState } from '../../../shared/printer';
import { useBridgePlugSwitch } from '../../api/bridgeQueries';
import { useLanguage, useT } from '../../i18n';
import type { BridgeSettings } from '../../lib/bridge';
import { cn } from '../../lib/cn';
import { plugSwitchActions, plugSwitchErrorText, plugView } from '../../lib/plug';
import { toast } from '../../lib/toast';
import { BottomSheet } from '../BottomSheet';
import { ConfirmDialog } from '../ConfirmDialog';
import { MachineLight } from './MachineLight';

interface PlugAccess {
  settings: BridgeSettings;
  revision: number;
}

/** Switching with its toasts: the bridge's answer says whether the plug followed (200) or the switch was only sent
 * (202). Rejects with the error, for the caller to show. */
function usePlugSwitching({ settings, revision }: PlugAccess) {
  const t = useT();
  const { mutation, switching } = useBridgePlugSwitch(settings, revision);
  const run = async (state: BridgePlugState) => {
    const result = await mutation.mutateAsync(state);
    if (!result.followed) toast.info(t.plug.switchPublished);
    else toast.success(state === 'on' ? t.plug.switchedOn : t.plug.switchedOff);
  };
  return { run, switching, requested: switching ? (mutation.variables ?? null) : null };
}

/** "Switch on" behind one confirmation; a refusal as a toast with the bridge's text. */
function SwitchOnButton({
  access,
  enabled,
  className,
  primary = false,
  describedBy,
}: {
  access: PlugAccess;
  enabled: boolean;
  className?: string;
  primary?: boolean;
  /** The id of the line that says why it is disabled. */
  describedBy?: string;
}) {
  const t = useT();
  const p = t.plug;
  const { run, switching, requested } = usePlugSwitching(access);
  const [asking, setAsking] = useState(false);
  const busy = requested === 'on';

  const switchOn = async () => {
    setAsking(false);
    try {
      await run('on');
    } catch (err) {
      toast.error(plugSwitchErrorText(err, t, window.location.origin));
    }
  };

  return (
    <>
      <button
        type="button"
        className={cn('btn min-h-11', primary ? 'btn-primary' : 'btn-secondary', className)}
        disabled={!enabled || switching}
        aria-describedby={describedBy}
        onClick={() => setAsking(true)}
      >
        {busy && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
        {busy ? p.switchingOn : p.switchOn}
      </button>
      <ConfirmDialog
        open={asking}
        title={p.onTitle}
        message={p.onText}
        confirmLabel={p.onSubmit}
        tone="primary"
        onConfirm={() => void switchOn()}
        onClose={() => setAsking(false)}
      />
    </>
  );
}

/**
 * "Switch off" with the double confirmation: the sheet warns, a check must be ticked, then the danger button. While
 * the bridge would refuse (`off_refused`, also when that changes with the sheet open) the button stays disabled with
 * its reason; a refusal that comes anyway stays in the sheet with the bridge's text.
 */
function SwitchOffButton({
  access,
  enabled,
  reason,
  className,
  describedBy,
}: {
  access: PlugAccess;
  enabled: boolean;
  reason: string | null;
  className?: string;
  describedBy?: string;
}) {
  const t = useT();
  const p = t.plug;
  const { run, switching, requested } = usePlugSwitching(access);
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const busy = requested === 'off';

  useEffect(() => {
    if (!open) {
      setChecked(false);
      setFailure(null);
    }
  }, [open]);

  const switchOff = async () => {
    setFailure(null);
    try {
      await run('off');
      setOpen(false);
    } catch (err) {
      setFailure(plugSwitchErrorText(err, t, window.location.origin));
    }
  };

  return (
    <>
      <button
        type="button"
        className={cn('btn btn-danger-line min-h-11', className)}
        disabled={!enabled || switching}
        aria-describedby={describedBy}
        onClick={() => setOpen(true)}
      >
        {busy && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
        {busy ? p.switchingOff : p.switchOff}
      </button>
      <BottomSheet
        open={open}
        onClose={() => !busy && setOpen(false)}
        title={p.offTitle}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary flex-1"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              {t.common.cancel}
            </button>
            <button
              type="button"
              className="btn btn-danger flex-1"
              disabled={!checked || !enabled || switching}
              onClick={() => void switchOff()}
            >
              {busy ? t.common.pleaseWait : p.offSubmit}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {(failure ?? (!enabled && reason)) && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-field border border-bad/40 bg-bad-soft px-3.5 py-3 text-sm text-ink"
            >
              <XCircle className="mt-0.5 size-4 shrink-0 text-bad" aria-hidden />
              <p className="m-0 min-w-0 break-words">{failure ?? reason}</p>
            </div>
          )}
          <div className="flex items-start gap-2.5 rounded-field border border-warn/40 bg-warn-soft px-3.5 py-3 text-sm text-ink">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
            <p className="m-0">{p.offWarning}</p>
          </div>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-field border border-line bg-sunk px-3.5 py-2.5 text-sm font-medium text-ink select-none">
            <input
              type="checkbox"
              className="size-5 shrink-0 accent-(--accent)"
              checked={checked}
              disabled={busy}
              onChange={(e) => setChecked(e.target.checked)}
            />
            <span>{p.offCheck}</span>
          </label>
        </div>
      </BottomSheet>
    </>
  );
}

function PlugTile({
  label,
  value,
  quiet,
  note,
}: {
  label: string;
  value: string | null;
  quiet?: boolean;
  note?: string | null;
}) {
  const t = useT();
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-field bg-sunk px-3 py-2.5 inset-ring inset-ring-line">
      <span className="lbl">
        {label}
        {note && <span className="muted font-normal"> · {note}</span>}
      </span>
      <span
        className={cn(
          'figure text-lg leading-tight font-semibold lg:text-xl',
          (quiet || value === null) && 'text-muted',
        )}
      >
        {value ?? t.printer.dash}
      </span>
    </div>
  );
}

/** The plug card; nothing for a bridge without a plug or before its first answer. */
export function PlugCard({ plug, settings, revision }: { plug: BridgePlugStatus | undefined } & PlugAccess) {
  const t = useT();
  const lang = useLanguage();
  const hintId = useId();
  const offlineId = useId();
  const view = plugView(plug, t, lang);
  if (!plug || !view) return null;
  const p = t.plug;
  const actions = plugSwitchActions(plug, t);
  const offline = view.availability !== 'online' && view.availability !== 'waiting';
  // The reason under the buttons: the off switch's (shown before anybody tries), else the on switch's. A plug
  // offline has its reason above already: the buttons point there.
  const hint = offline
    ? null
    : actions.off.visible && actions.off.reason
      ? actions.off.reason
      : actions.on.visible
        ? actions.on.reason
        : null;
  const reasonId = offline ? offlineId : hintId;
  const access = { settings, revision };

  return (
    <section className="card flex flex-col gap-4 p-4 lg:p-5" aria-labelledby="printer-plug">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="printer-plug" className="text-[15px] font-semibold">
          {p.title}
          {plug.simulated && <span className="muted ml-2 text-xs font-normal">{p.simulated}</span>}
        </h2>
        <MachineLight light={view.light}>{view.stateText}</MachineLight>
      </div>

      {view.offlineText && (
        <p
          id={offlineId}
          role="status"
          className={cn('m-0 text-sm', offline ? 'font-medium text-warn' : 'muted')}
        >
          {view.offlineText}
        </p>
      )}

      <div className="grid grid-cols-2 gap-2 lg:gap-3">
        <PlugTile label={p.power} value={view.power} quiet={view.staleText !== null || offline} />
        <PlugTile
          label={p.today}
          value={view.today}
          quiet={view.energyStale}
          note={view.energyStale && view.today !== null ? p.energyStale : null}
        />
      </div>

      {(view.facts.length > 0 || view.staleText || view.autoOffText) && (
        <div className="flex flex-col gap-1">
          {view.facts.length > 0 && (
            <p className={cn('figure m-0 text-xs', view.staleText ? 'text-muted' : 'text-ink-2')}>
              {view.facts.map((fact) => fact.value).join(' · ')}
            </p>
          )}
          {view.staleText && <p className="muted m-0 text-xs">{view.staleText}</p>}
          {view.autoOffText && <p className="muted m-0 text-xs">{view.autoOffText}</p>}
        </div>
      )}

      <div className="flex flex-col gap-2 border-t border-line pt-4">
        <div className="flex flex-wrap gap-2">
          {actions.on.visible && (
            <SwitchOnButton
              access={access}
              enabled={actions.on.enabled}
              className="flex-1 sm:flex-none"
              describedBy={actions.on.reason ? reasonId : undefined}
            />
          )}
          {actions.off.visible && (
            <SwitchOffButton
              access={access}
              enabled={actions.off.enabled}
              reason={actions.off.reason}
              className="flex-1 sm:flex-none"
              describedBy={actions.off.reason ? reasonId : undefined}
            />
          )}
        </div>
        {hint && (
          <p id={hintId} className="muted m-0 text-xs">
            {hint}
          </p>
        )}
      </div>
    </section>
  );
}

/**
 * Where the camera would be while the printer has no power: the frame of the camera's size (nothing moves when the
 * plug's state comes after the snapshot) with "Printer off" and "Switch on".
 */
export function PrinterOffPanel({ plug, settings, revision }: { plug: BridgePlugStatus } & PlugAccess) {
  const t = useT();
  const p = t.plug;
  const headingId = useId();
  const actions = plugSwitchActions(plug, t);
  return (
    <div className="order-0 lg:order-none">
      <section
        className="-mx-4 lg:mx-0 lg:flex lg:flex-col lg:gap-3 lg:rounded-card lg:bg-surface lg:p-4 lg:inset-ring lg:inset-ring-line"
        aria-labelledby={headingId}
      >
        <h2 className="section-title sr-only lg:not-sr-only">{t.printer.camera}</h2>
        <div className="camera-frame relative flex aspect-video w-full flex-col items-center justify-center gap-1 overflow-hidden rounded-none px-6 text-center lg:rounded-card">
          <Power className="camera-muted mb-1 size-6" aria-hidden />
          <p id={headingId} className="camera-ink m-0 text-sm font-medium">
            {p.printerOffTitle}
          </p>
          <p className="camera-muted m-0 max-w-sm text-xs">{p.printerOffHint}</p>
          <SwitchOnButton
            access={{ settings, revision }}
            enabled={actions.on.enabled}
            primary
            className="mt-2"
          />
          {actions.on.reason && <p className="camera-muted m-0 mt-1 max-w-sm text-xs">{actions.on.reason}</p>}
        </div>
      </section>
    </div>
  );
}
