// The printer's smart plug in the printer view (admins; AP-44): whether it is on, the power now, today's energy, and
// whether the plug can be read at all ("plug offline" when the plug or the MQTT bridge that owns it is down; nothing
// for a bridge without a plug). Switching on and off is a hold of 2 s (HoldButton.tsx; the owner's rule, as the
// panel's plate hold) – no dialog. The bridge's warnings never lock the off (owner, 2026-12-19): they stand under
// the switch as hints, and while the printer prints the off is an emergency stop behind a hold of 10 s.
// `PrinterOffPanel` stands in the camera's place while the plug is off.

import { Power } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import type { BridgePlugStatus } from '../../../shared/bridge';
import type { BridgePlugState } from '../../../shared/printer';
import { useBridgePlugSwitch } from '../../api/bridgeQueries';
import { useLanguage, useT } from '../../i18n';
import type { BridgeSettings } from '../../lib/bridge';
import { cn } from '../../lib/cn';
import {
  needsEmergencyHold,
  PLUG_OFF_HOLD_MS,
  plugSwitchActions,
  plugSwitchErrorText,
  plugView,
} from '../../lib/plug';
import { toast } from '../../lib/toast';
import { HoldButton } from '../HoldButton';
import { MachineLight } from './MachineLight';
import { CAMERA_PLACE, COMPACT_PLACE, usePrinterCameraExpected } from './PrinterCamera';

interface PlugAccess {
  settings: BridgeSettings;
  revision: number;
}

/**
 * One switch of the plug as a hold: 2 s, or 10 s for the emergency stop (sent with `emergency: true`, only from that
 * hold). The bridge's answer says whether the plug followed (200) or the switch was only sent (202); a refusal shows
 * the bridge's text as a toast, and a 409 that asks for the emergency hold calls `onNeedsEmergency`.
 */
function PlugSwitch({
  access,
  state,
  enabled,
  emergency = false,
  primary = false,
  className,
  describedBy,
  onNeedsEmergency,
}: {
  access: PlugAccess;
  state: BridgePlugState;
  enabled: boolean;
  emergency?: boolean;
  primary?: boolean;
  className?: string;
  /** The ids of the lines that say why it is disabled or what to know. */
  describedBy?: string;
  onNeedsEmergency?: () => void;
}) {
  const t = useT();
  const p = t.plug;
  const { mutation, switching } = useBridgePlugSwitch(access.settings, access.revision);
  const busy = switching && mutation.variables?.state === state;
  const run = async () => {
    try {
      const result = await mutation.mutateAsync(emergency ? { state, emergency: true } : { state });
      if (!result.followed) toast.info(p.switchPublished);
      else toast.success(state === 'on' ? p.switchedOn : p.switchedOff);
    } catch (err) {
      if (needsEmergencyHold(err)) onNeedsEmergency?.();
      toast.error(plugSwitchErrorText(err, t, window.location.origin));
    }
  };
  return (
    <HoldButton
      label={state === 'on' ? p.switchOn : p.switchOff}
      hint={emergency ? p.emergencyHint : p.holdHint}
      busy={busy}
      busyLabel={state === 'on' ? p.switchingOn : p.switchingOff}
      disabled={!enabled || switching}
      tone={state === 'off' ? 'danger' : primary ? 'primary' : 'secondary'}
      actionKey={emergency ? `${state}-emergency` : state}
      holdMs={emergency ? PLUG_OFF_HOLD_MS.emergency : PLUG_OFF_HOLD_MS.normal}
      urgent={emergency}
      className={className}
      describedBy={describedBy}
      onComplete={() => void run()}
    />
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
  const warningsId = useId();
  // A 409 `off_needs_emergency` turns the off into the emergency hold until the bridge's hold or the state changes.
  const [forcedEmergency, setForcedEmergency] = useState(false);
  const offHold = plug?.switch.off_hold;
  const plugState = plug?.state;
  useEffect(() => setForcedEmergency(false), [offHold, plugState]);
  const view = plugView(plug, t, lang);
  if (!plug || !view) return null;
  const p = t.plug;
  const actions = plugSwitchActions(plug, t, forcedEmergency);
  const emergency = actions.off.hold === 'emergency';
  const offline = view.availability !== 'online' && view.availability !== 'waiting';
  // What to know before switching off: hints under the switch, never a lock.
  const warnings = actions.off.visible && !offline ? actions.off.warnings : [];
  // The reason under the switch: the off switch's (shown before anybody tries), else the on switch's. A plug offline
  // has its reason above already: the switch points there.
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
    <section className="card flex min-w-0 flex-col gap-4 p-4 lg:p-5" aria-labelledby="printer-plug">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="printer-plug" className="text-[15px] font-semibold">
          {p.title}
          {plug.simulated && (
            <>
              {' '}
              <span className="muted ml-1 text-xs font-normal">{p.simulated}</span>
            </>
          )}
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

      {/* Values, then the switch below a line with what to know right under it (owner, 2026-12-19); on the desktop
          the switch at the card's foot, level with the details beside it. */}
      <div className="grid flex-1 grid-cols-1 content-between gap-4">
        <div className="flex flex-col gap-3">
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
        </div>

        <div className="flex flex-col gap-2 border-t border-line pt-4">
          <div className="flex w-full flex-wrap gap-2">
            {actions.on.visible && (
              <PlugSwitch
                access={access}
                state="on"
                enabled={actions.on.enabled}
                className="flex-1"
                describedBy={actions.on.reason ? reasonId : undefined}
              />
            )}
            {actions.off.visible && (
              <PlugSwitch
                access={access}
                state="off"
                enabled={actions.off.enabled}
                emergency={emergency}
                className="flex-1"
                describedBy={
                  [actions.off.reason ? reasonId : null, warnings.length > 0 ? warningsId : null]
                    .filter(Boolean)
                    .join(' ') || undefined
                }
                onNeedsEmergency={() => setForcedEmergency(true)}
              />
            )}
          </div>
          {hint && (
            <p id={hintId} className="muted m-0 text-xs">
              {hint}
            </p>
          )}
          {warnings.length > 0 && (
            <ul id={warningsId} className="m-0 flex list-none flex-col gap-0.5 p-0 text-xs lg:text-[13px]">
              {warnings.map((text, index) => (
                <li key={text} className={cn(index === 0 && emergency ? 'font-medium text-bad' : 'muted')}>
                  {text}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

/**
 * The camera's place while the printer has no power (nothing moves when the plug's state comes after the snapshot):
 * with a camera its frame, without one the compact box, each with "Printer off" and the hold to switch on.
 */
export function PrinterOffPanel({ plug, settings, revision }: { plug: BridgePlugStatus } & PlugAccess) {
  const t = useT();
  const p = t.plug;
  const headingId = useId();
  const reasonId = useId();
  const actions = plugSwitchActions(plug, t);
  // Unknown yet: the frame, as the camera shows while it asks.
  const compact = usePrinterCameraExpected(settings, revision) === false;
  const switchOn = (
    <PlugSwitch
      access={{ settings, revision }}
      state="on"
      enabled={actions.on.enabled}
      primary
      describedBy={actions.on.reason ? reasonId : undefined}
    />
  );

  if (compact) {
    return (
      <section
        className={cn(
          'card flex flex-col justify-center gap-3 p-4 lg:flex-row lg:items-center lg:justify-between lg:px-5',
          COMPACT_PLACE,
          CAMERA_PLACE,
        )}
        aria-labelledby={headingId}
      >
        <div className="flex min-w-0 items-start gap-3">
          <Power className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden />
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 id={headingId} className="m-0 text-[15px] font-semibold">
              {p.printerOffTitle}
            </h2>
            <p className="muted m-0 text-sm">{p.printerOffHint}</p>
            {actions.on.reason && (
              <p id={reasonId} className="muted m-0 text-xs">
                {actions.on.reason}
              </p>
            )}
          </div>
        </div>
        <div className="shrink-0">{switchOn}</div>
      </section>
    );
  }

  return (
    <div className={CAMERA_PLACE}>
      <section
        className="-mx-4 lg:mx-0 lg:flex lg:h-full lg:flex-col lg:gap-3 lg:rounded-card lg:bg-surface lg:p-4 lg:inset-ring lg:inset-ring-line"
        aria-labelledby={headingId}
      >
        <h2 className="section-title sr-only lg:not-sr-only">{t.printer.camera}</h2>
        <div className="lg:flex lg:flex-1 lg:items-center">
          <div className="camera-frame relative flex aspect-video w-full flex-col items-center justify-center gap-1 overflow-hidden rounded-none px-6 text-center lg:rounded-card">
            <Power className="camera-muted mb-1 size-6" aria-hidden />
            <p id={headingId} className="camera-ink m-0 text-sm font-medium">
              {p.printerOffTitle}
            </p>
            <p className="camera-muted m-0 max-w-sm text-xs">{p.printerOffHint}</p>
            <div className="mt-2">{switchOn}</div>
            {actions.on.reason && (
              <p id={reasonId} className="camera-muted m-0 mt-1 max-w-sm text-xs">
                {actions.on.reason}
              </p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
