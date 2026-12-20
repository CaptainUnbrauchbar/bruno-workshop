// The temperatures of the printer view and their controls (AP-42, to-do `extended-control-ui`; the owner's variant
// A, 2026-12-20: the controls sit where the value is read). The nozzle and bed tiles open a sheet with a stepper and
// presets from the spools in the AMS; heating asks first and names when the bridge switches the heater off again
// (its 30-minute hold); switching off does not ask. A fourth tile, when the bridge reports the fans, opens the part
// cooling fan. The chamber is read only. Every control follows `extendedControlState` (client/lib/extendedControl.ts):
// disabled with the reason as a bracket state, never hidden. A command counts as done when the bridge confirmed it;
// a refusal shows the bridge's own message. Admin only, as the bridge's routes are.

import { ChevronRight, LoaderCircle, Minus, Plus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { BridgeSlot, PrinterSnapshot, Temperature } from '../../../shared/bridge';
import { formatClock } from '../../../shared/format';
import { formatNumber } from '../../../shared/i18n/core';
import { HEAT_HOLD_MINUTES, type AirductMode, type Heater } from '../../../shared/printer';
import { useBridgeExtendedControls, useBridgePrinterControls } from '../../api/bridgeQueries';
import { useLanguage, useT, type Messages } from '../../i18n';
import type { BridgeSettings } from '../../lib/bridge';
import { bridgeActionErrorMessage } from '../../lib/bridgeQueue';
import { cn } from '../../lib/cn';
import {
  AIRDUCT_CONTROL,
  extendedControlState,
  FAN_CHOICES,
  heatOffAt,
  HEATER_MAX_C,
  heating,
  initialTarget,
  stepTarget,
  temperaturePresets,
  type ExtendedControlState,
} from '../../lib/extendedControl';
import { toast } from '../../lib/toast';
import { BottomSheet } from '../BottomSheet';
import { ConfirmDialog } from '../ConfirmDialog';
import { MachineLight } from './MachineLight';
import type { Light } from '../../lib/printer';

interface PrinterTemperaturesProps {
  snapshot: PrinterSnapshot;
  settings: BridgeSettings;
  revision: number;
  /** The spools in the slots, for the presets; none without the slot API. */
  slots?: readonly BridgeSlot[];
}

/** The bracket state and the one-line reason of a control that cannot act now; `null` when it can. */
export function ExtendedGateLine({
  state,
  heat = false,
  feed = false,
}: {
  state: ExtendedControlState;
  /** Heating: the plate rule too. */
  heat?: boolean;
  /** Loading and unloading: its own words for a print. */
  feed?: boolean;
}) {
  const t = useT();
  const e = t.extendedControl;
  if (state.gate) {
    const word: Record<NonNullable<ExtendedControlState['gate']>, [string, Light]> = {
      bridge: [e.states.offline, { tone: 'muted', live: false }],
      offline: [e.states.offline, { tone: 'muted', live: false }],
      printing: [e.states.locked, { tone: 'muted', live: false }],
      changing: [e.states.changing, { tone: 'accent', live: true }],
      busy: [e.states.waiting, { tone: 'accent', live: true }],
    };
    const [text, light] = word[state.gate];
    return (
      <p className="muted m-0 flex items-baseline gap-2 text-xs" role="status">
        <MachineLight light={light} className="shrink-0">
          {text}
        </MachineLight>
        <span>{feed && state.gate === 'printing' ? e.reasons.printingFeed : e.reasons[state.gate]}</span>
      </p>
    );
  }
  if (heat && state.plateGate) {
    return (
      <div
        className="flex flex-col gap-1.5 rounded-field border border-warn/40 bg-warn-soft px-3 py-2 text-sm text-ink sm:flex-row sm:items-center sm:justify-between"
        role="status"
      >
        <span className="flex items-baseline gap-2">
          <MachineLight light={{ tone: 'warn', live: false }} className="shrink-0">
            {e.states.plate}
          </MachineLight>
          <span>{e.reasons.plate}</span>
        </span>
        <Link to="?tab=queue" className="shrink-0 font-medium text-accent-ink hover:underline">
          {e.toPlate} →
        </Link>
      </div>
    );
  }
  return null;
}

function degrees(value: number, lang: ReturnType<typeof useLanguage>): string {
  return formatNumber(Math.round(value), lang);
}

/** One tile: the label (with a chevron when it opens a sheet), the value, the target line and the auto-off line. */
function Tile({
  label,
  value,
  unit,
  sub,
  note,
  hot = false,
  openLabel,
  onOpen,
}: {
  label: string;
  value: ReactNode;
  unit: string;
  sub?: string;
  note?: string | null;
  hot?: boolean;
  openLabel?: string;
  onOpen?: () => void;
}) {
  const body = (
    <>
      <span className="flex items-center justify-between gap-2">
        <span className="lbl">{label}</span>
        {onOpen && <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />}
      </span>
      <span className={cn('figure text-lg leading-tight font-semibold lg:text-xl', hot && 'text-accent-ink')}>
        {value}
        <span className="muted ml-1 text-[13px] font-normal">{unit}</span>
      </span>
      {sub !== undefined && <span className="muted truncate text-xs">{sub || '\u00a0'}</span>}
      {note !== undefined && (
        <span className="figure truncate text-xs text-accent-ink">{note ?? '\u00a0'}</span>
      )}
    </>
  );
  const box =
    'flex min-w-0 flex-col gap-1 rounded-field bg-sunk px-3 py-2.5 text-left inset-ring inset-ring-line lg:px-3.5 lg:py-3';
  return onOpen ? (
    <button
      type="button"
      className={cn(box, 'cursor-pointer hover:bg-raised')}
      aria-label={openLabel}
      onClick={onOpen}
    >
      {body}
    </button>
  ) : (
    <div className={box}>{body}</div>
  );
}

function current(temp: Temperature | null, t: Messages, lang: ReturnType<typeof useLanguage>): ReactNode {
  return temp?.current === null || temp?.current === undefined ? (
    <span className="muted font-sans text-sm font-normal">{t.printer.unknown}</span>
  ) : (
    degrees(temp.current, lang)
  );
}

export function PrinterTemperatures({ snapshot, settings, revision, slots }: PrinterTemperaturesProps) {
  const t = useT();
  const e = t.extendedControl;
  const lang = useLanguage();
  const controls = useBridgePrinterControls(settings, revision);
  const commands = useBridgeExtendedControls(settings, revision);
  const state = extendedControlState(snapshot, {
    bridgeAnswers: controls.bridgeAnswers,
    busy: controls.busy,
  });
  const [open, setOpen] = useState<Heater | 'fan' | null>(null);
  const [asking, setAsking] = useState<{ heater: Heater; target: number } | null>(null);
  const fans = snapshot.fans ?? null;

  const fail = (err: unknown) => toast.error(bridgeActionErrorMessage(err, t, window.location.origin));

  const heat = async (heater: Heater, target: number) => {
    setAsking(null);
    const name = e.heater[heater];
    try {
      const result = await commands.temperature.mutateAsync({ heater, target });
      if (result.reported_target !== target) {
        toast.success(e.toasts.otherTarget(heater, degrees(result.reported_target, lang)));
      } else if (target === 0) {
        toast.success(e.toasts.off(name));
      } else if (result.off_at) {
        toast.success(e.toasts.heatingUntil(name, degrees(target, lang), formatClock(result.off_at)));
      } else {
        toast.success(e.toasts.heating(name, degrees(target, lang)));
      }
    } catch (err) {
      fail(err);
    }
  };

  const setFan = async (percent: number) => {
    try {
      await commands.fan.mutateAsync(percent);
      toast.success(percent === 0 ? e.toasts.fanOff : e.toasts.fan(formatNumber(percent, lang)));
    } catch (err) {
      fail(err);
    }
  };

  const setAirduct = async (mode: AirductMode) => {
    try {
      await commands.airduct.mutateAsync(mode);
      toast.success(e.toasts.airduct(e.airductMode[mode]));
    } catch (err) {
      fail(err);
    }
  };

  const heaterTile = (heater: Heater) => {
    const temp = snapshot.temperatures[heater];
    const target = temp.target;
    const offAt = heatOffAt(snapshot, heater);
    return (
      <Tile
        label={e.heater[heater]}
        value={current(temp, t, lang)}
        unit="°C"
        sub={target === null ? '' : target > 0 ? e.target(degrees(target, lang)) : e.off}
        note={offAt ? e.offAt(formatClock(offAt)) : null}
        hot={heating(snapshot, heater)}
        openLabel={e.openHeater(e.heater[heater])}
        onOpen={() => setOpen(heater)}
      />
    );
  };

  const chamber = snapshot.temperatures.chamber;
  const askedOffAt = formatClock(new Date(Date.now() + HEAT_HOLD_MINUTES * 60_000).toISOString());

  return (
    <>
      <div
        className={cn(
          'grid gap-2 lg:gap-3',
          // Four tiles: two by two on the phone and in the narrow status column beside the camera (from 1280 px).
          fans ? 'grid-cols-2 sm:grid-cols-4 xl:grid-cols-2' : 'grid-cols-3',
        )}
      >
        {heaterTile('nozzle')}
        {heaterTile('bed')}
        <Tile
          label={t.printer.chamber}
          value={current(chamber, t, lang)}
          unit="°C"
          sub={fans ? '' : undefined}
          note={fans ? null : undefined}
        />
        {fans && (
          <Tile
            label={e.fan}
            value={
              fans.part_cooling_percent === null ? (
                <span className="muted font-sans text-sm font-normal">{t.printer.unknown}</span>
              ) : (
                formatNumber(fans.part_cooling_percent, lang)
              )
            }
            unit="%"
            sub=""
            note={null}
            hot={(fans.part_cooling_percent ?? 0) > 0}
            openLabel={e.openFan}
            onOpen={() => setOpen('fan')}
          />
        )}
      </div>

      <TemperatureSheet
        heater={open === 'fan' ? null : open}
        snapshot={snapshot}
        state={state}
        slots={slots}
        pending={commands.temperature.isPending}
        onClose={() => setOpen(null)}
        onHeat={(heater, target) => {
          setOpen(null);
          setAsking({ heater, target });
        }}
        onOff={(heater) => {
          setOpen(null);
          void heat(heater, 0);
        }}
      />
      <FanSheet
        open={open === 'fan'}
        snapshot={snapshot}
        state={state}
        pendingPercent={commands.fan.isPending ? (commands.fan.variables ?? null) : null}
        onClose={() => setOpen(null)}
        onFan={(percent) => void setFan(percent)}
        onAirduct={(mode) => void setAirduct(mode)}
      />
      <ConfirmDialog
        open={asking !== null}
        title={asking ? e.confirmHeatTitle(e.heater[asking.heater]) : ''}
        message={
          asking ? e.confirmHeatText(e.heater[asking.heater], degrees(asking.target, lang), askedOffAt) : ''
        }
        confirmLabel={e.confirmHeat}
        tone="primary"
        onConfirm={() => asking && void heat(asking.heater, asking.target)}
        onClose={() => setAsking(null)}
      />
    </>
  );
}

function TemperatureSheet({
  heater,
  snapshot,
  state,
  slots,
  pending,
  onClose,
  onHeat,
  onOff,
}: {
  heater: Heater | null;
  snapshot: PrinterSnapshot;
  state: ExtendedControlState;
  slots: readonly BridgeSlot[] | undefined;
  pending: boolean;
  onClose: () => void;
  onHeat: (heater: Heater, target: number) => void;
  onOff: (heater: Heater) => void;
}) {
  if (heater === null) return null;
  // A fresh body per opening: the stepper starts from the heater's target or the first preset.
  return (
    <TemperatureSheetBody
      key={heater}
      heater={heater}
      snapshot={snapshot}
      state={state}
      slots={slots}
      pending={pending}
      onClose={onClose}
      onHeat={onHeat}
      onOff={onOff}
    />
  );
}

function TemperatureSheetBody({
  heater,
  snapshot,
  state,
  slots,
  pending,
  onClose,
  onHeat,
  onOff,
}: {
  heater: Heater;
  snapshot: PrinterSnapshot;
  state: ExtendedControlState;
  slots: readonly BridgeSlot[] | undefined;
  pending: boolean;
  onClose: () => void;
  onHeat: (heater: Heater, target: number) => void;
  onOff: (heater: Heater) => void;
}) {
  const t = useT();
  const e = t.extendedControl;
  const lang = useLanguage();
  const presets = temperaturePresets(slots, heater);
  const [value, setValue] = useState(() => initialTarget(snapshot, heater, presets));
  const temp = snapshot.temperatures[heater];
  const on = heating(snapshot, heater);
  const offAt = heatOffAt(snapshot, heater);
  const facts = [
    temp.current === null ? t.printer.unknown : e.now(degrees(temp.current, lang)),
    on && temp.target !== null ? e.target(degrees(temp.target, lang)) : e.off,
    offAt ? e.offAt(formatClock(offAt)) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <BottomSheet
      open
      onClose={onClose}
      title={e.heater[heater]}
      description={<span className="figure">{facts}</span>}
      footer={
        <>
          <button
            type="button"
            className="btn btn-secondary flex-1"
            disabled={!state.switchOff || !on}
            onClick={() => onOff(heater)}
          >
            {e.switchOff}
          </button>
          <button
            type="button"
            className="btn btn-primary flex-1"
            disabled={!state.heat || value <= 0 || pending}
            onClick={() => onHeat(heater, value)}
          >
            {pending && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
            {e.heatTo(degrees(value, lang))}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div role="group" aria-label={e.targetLabel} className="seg flex items-center gap-0.5 p-[3px]">
          <button
            type="button"
            className="btn btn-ghost btn-icon min-h-12 w-12"
            aria-label={e.decrease}
            disabled={!state.heat || value <= 0}
            onClick={() => setValue((v) => stepTarget(v, -1, heater))}
          >
            <Minus className="size-4" aria-hidden />
          </button>
          <output
            className="figure min-w-[5.5ch] flex-1 text-center text-2xl font-semibold"
            aria-live="polite"
          >
            {degrees(value, lang)}
            <span className="muted ml-1 text-[13px] font-normal">°C</span>
          </output>
          <button
            type="button"
            className="btn btn-ghost btn-icon min-h-12 w-12"
            aria-label={e.increase}
            disabled={!state.heat || value >= HEATER_MAX_C[heater]}
            onClick={() => setValue((v) => stepTarget(v, 1, heater))}
          >
            <Plus className="size-4" aria-hidden />
          </button>
        </div>
        {presets.length > 0 && (
          <div role="group" aria-label={e.presets} className="flex flex-wrap gap-2">
            {presets.map((preset) => (
              <button
                key={preset.material}
                type="button"
                className={cn('chip', value === preset.target && 'chip-active')}
                aria-pressed={value === preset.target}
                disabled={!state.heat}
                onClick={() => setValue(preset.target)}
              >
                {preset.material} <span className="figure">{degrees(preset.target, lang)} °C</span>
              </button>
            ))}
          </div>
        )}
        <p className="muted m-0 text-sm">{e.autoOff}</p>
        <ExtendedGateLine state={state} heat />
      </div>
    </BottomSheet>
  );
}

function FanSheet({
  open,
  snapshot,
  state,
  pendingPercent,
  onClose,
  onFan,
  onAirduct,
}: {
  open: boolean;
  snapshot: PrinterSnapshot;
  state: ExtendedControlState;
  pendingPercent: number | null;
  onClose: () => void;
  onFan: (percent: number) => void;
  onAirduct: (mode: AirductMode) => void;
}) {
  const t = useT();
  const e = t.extendedControl;
  const lang = useLanguage();
  const percent = snapshot.fans?.part_cooling_percent ?? null;
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={e.fanTitle}
      footer={
        <button type="button" className="btn btn-secondary flex-1" onClick={onClose}>
          {t.common.close}
        </button>
      }
    >
      <div className="flex flex-col gap-4">
        <div role="group" aria-label={e.fanTitle} className="seg grid grid-cols-6 gap-0.5 p-[3px]">
          {FAN_CHOICES.map((choice) => {
            const selected = percent === choice;
            return (
              <button
                key={choice}
                type="button"
                className={cn('btn btn-sm min-h-11 px-1 text-xs', selected ? 'seg-item-active' : 'seg-item')}
                aria-pressed={selected}
                disabled={!state.fan}
                onClick={() => !selected && onFan(choice)}
              >
                {pendingPercent === choice ? (
                  <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
                ) : choice === 0 ? (
                  e.fanOff
                ) : (
                  <span className="figure">{formatNumber(choice, lang)} %</span>
                )}
              </button>
            );
          })}
        </div>
        {AIRDUCT_CONTROL && (
          <section className="flex flex-col gap-2">
            <h3 className="lbl">{e.airduct}</h3>
            <div role="group" aria-label={e.airduct} className="seg grid grid-cols-2 gap-0.5 p-[3px]">
              {(['cooling', 'heating'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className="btn btn-sm seg-item min-h-11 text-xs"
                  disabled={state.gate !== null}
                  onClick={() => onAirduct(mode)}
                >
                  {e.airductMode[mode]}
                </button>
              ))}
            </div>
          </section>
        )}
        {!state.fan && <ExtendedGateLine state={state} />}
      </div>
    </BottomSheet>
  );
}
