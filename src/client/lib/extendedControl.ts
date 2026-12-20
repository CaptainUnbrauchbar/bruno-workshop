// When the printer view offers which command of the extended control (AP-42, to-do `extended-control-ui`), DOM-free:
// the rules of the bridge (`bruno-bridge`, `src/services/printer/control-rules.ts`) read from the snapshot, so that a
// control is enabled only when the bridge would take the command. The bridge still decides; its refusal shows with
// its own message (a queue job being started, the AMS reading a tag – things the snapshot does not show).
//
// - Every command needs the printer in sight (`printerInSight`) and the bridge answering.
// - During a print (preparing, printing, paused) only the part cooling fan: the print sets the temperatures.
// - Heating above 0 needs the plate confirmed clear: a part on a heated bed deforms. Switching off always works
//   outside a print.
// - While a filament change runs, or another command of the app is on its way, nothing heats or feeds.
// - Loading only into an empty extruder from a ready slot with nozzle temperatures; unloading only an AMS slot (the
//   external holder's filament is pulled out by hand).
// - The air duct: not offered while its mode names are unconfirmed on the P2S (`AIRDUCT_CONTROL`).

import type { BridgeSlot, PrinterSnapshot } from '../../shared/bridge';
import { BED_MAX_C, NOZZLE_MAX_C, type Heater } from '../../shared/printer';
import { isWorking } from './printer';
import { printerInSight, type ControlContext } from './printerControls';

export type ExtendedCommand = 'temperature' | 'fan' | 'airduct' | 'load' | 'unload';

/** The air duct switch stays hidden until its mode names were compared with the printer's screen. */
export const AIRDUCT_CONTROL = false;

/** The step of the temperature stepper, in °C. */
export const TEMPERATURE_STEP_C = 5;

/** The part cooling fan's choices in the sheet (steps of the printer's screen, `FAN_STEP_PERCENT`). */
export const FAN_CHOICES = [0, 20, 40, 60, 80, 100] as const;

/** The highest target per heater. */
export const HEATER_MAX_C: Record<Heater, number> = { nozzle: NOZZLE_MAX_C, bed: BED_MAX_C };

/**
 * Why the commands that heat or feed are off, in the order the bridge checks: the bridge does not answer, the printer
 * is out of sight, a print runs, a filament change runs, another command is on its way. `null`: none of these.
 */
export type ExtendedGate = 'bridge' | 'offline' | 'printing' | 'changing' | 'busy';

export interface ExtendedControlState {
  gate: ExtendedGate | null;
  /** All else would allow heating, but the plate is not confirmed clear. */
  plateGate: boolean;
  /** A target above 0. */
  heat: boolean;
  /** A target of 0: outside a print whenever the printer is in sight. */
  switchOff: boolean;
  /** The part cooling fan: whenever the printer is in sight, also during a print. */
  fan: boolean;
  /** Loading or unloading a slot (each with its own conditions, `slotFeed`). */
  feed: boolean;
}

/**
 * A filament change runs (a load or unload of the bridge, or one at the printer's screen): the bridge's
 * `filament_changing` (`ams_status` high byte 1, as its own guards read it; the P2S reports no stage for a change
 * outside a print), the stage on an older bridge without the field.
 */
export function filamentChanging(snapshot: PrinterSnapshot): boolean {
  return snapshot.filament_changing ?? snapshot.stage?.name === 'changing_filament';
}

/** What the extended control offers for this snapshot. */
export function extendedControlState(
  snapshot: PrinterSnapshot,
  context: ControlContext,
): ExtendedControlState {
  const gate: ExtendedGate | null = !context.bridgeAnswers
    ? 'bridge'
    : !printerInSight(snapshot)
      ? 'offline'
      : isWorking(snapshot.state)
        ? 'printing'
        : filamentChanging(snapshot)
          ? 'changing'
          : context.busy
            ? 'busy'
            : null;
  const reachable = gate !== 'bridge' && gate !== 'offline';
  const plateClear = snapshot.plate.state === 'clear';
  return {
    gate,
    plateGate: gate === null && !plateClear,
    heat: gate === null && plateClear,
    switchOff: reachable && gate !== 'printing' && !context.busy,
    fan: reachable && !context.busy,
    feed: gate === null,
  };
}

/** The heater's target is above 0. */
export function heating(snapshot: PrinterSnapshot, heater: Heater): boolean {
  return (snapshot.temperatures[heater].target ?? 0) > 0;
}

/**
 * When the bridge switches the heater back off (its 30-minute hold), while the heater is on, no print has taken it
 * and the time is still ahead by the bridge's clock; `null` otherwise and on a bridge that does not send it.
 */
export function heatOffAt(snapshot: PrinterSnapshot, heater: Heater): string | null {
  const at = snapshot.heat_off_at?.[heater] ?? null;
  if (at === null || !heating(snapshot, heater) || isWorking(snapshot.state)) return null;
  const due = Date.parse(at);
  const now = Date.parse(snapshot.generated_at);
  return Number.isNaN(due) || Number.isNaN(now) || due <= now ? null : at;
}

/** The value the stepper starts with: the heater's target while it heats, else the first preset, else a default. */
export function initialTarget(
  snapshot: PrinterSnapshot,
  heater: Heater,
  presets: readonly TemperaturePreset[],
) {
  const target = snapshot.temperatures[heater].target ?? 0;
  if (target > 0) return Math.min(target, HEATER_MAX_C[heater]);
  return presets[0]?.target ?? (heater === 'nozzle' ? 220 : 60);
}

/** The stepper's next value, kept within 0 and the heater's limit. */
export function stepTarget(value: number, direction: 1 | -1, heater: Heater): number {
  return Math.min(HEATER_MAX_C[heater], Math.max(0, value + direction * TEMPERATURE_STEP_C));
}

/**
 * The nozzle temperature of a filament change for a slot: the middle of its reported range, as the bridge sends it
 * (and the printer's screen chose it); `null` without a range.
 */
export function slotChangeTemperature(slot: BridgeSlot | undefined): number | null {
  const min = slot?.reported?.nozzle_temp_min ?? null;
  const max = slot?.reported?.nozzle_temp_max ?? null;
  if (min === null || max === null || min <= 0 || max < min) return null;
  return Math.round((min + max) / 2);
}

/** A preset of the temperature sheet: its material (and the slots it is in) and the target. */
export interface TemperaturePreset {
  material: string;
  target: number;
}

/**
 * Usual bed temperatures per material (the slicer's defaults on a textured plate); the bridge knows no bed value of
 * a spool. Only these materials get a bed preset.
 */
const BED_PRESETS_C: Readonly<Record<string, number>> = {
  PLA: 55,
  PETG: 70,
  PCTG: 70,
  ABS: 90,
  ASA: 90,
  TPU: 35,
  PC: 100,
};

/** The material of a slot as the printer reports it (`PLA`, `PETG` …), upper case. */
function slotMaterial(slot: BridgeSlot): string | null {
  const type = slot.reported?.tray_type?.trim();
  return type ? type.toUpperCase() : null;
}

/**
 * The presets of a heater from the spools in the AMS: per material in the slots, the nozzle at the middle of its
 * range (as for a filament change), the bed at the material's usual value. Each material once, in slot order.
 */
export function temperaturePresets(
  slots: readonly BridgeSlot[] | undefined,
  heater: Heater,
): TemperaturePreset[] {
  const presets: TemperaturePreset[] = [];
  for (const slot of slots ?? []) {
    if (slot.external || slot.present !== true) continue;
    const material = slotMaterial(slot);
    if (!material || presets.some((preset) => preset.material === material)) continue;
    const target =
      heater === 'nozzle'
        ? slotChangeTemperature(slot)
        : (BED_PRESETS_C[material.split(/[\s-]/)[0]!] ?? null);
    if (target !== null && target <= HEATER_MAX_C[heater]) presets.push({ material, target });
  }
  return presets;
}

/** Why a slot cannot be loaded or unloaded now, besides the gate. */
export type SlotFeedBlock =
  'unloadFirst' | 'externalLoaded' | 'empty' | 'notReady' | 'amsReading' | 'noTemperatures';

export interface SlotFeed {
  action: 'load' | 'unload';
  enabled: boolean;
  /** The nozzle temperature of the change; `null` when the slot reports no range. */
  temperature: number | null;
  block: SlotFeedBlock | null;
}

/** The raw tray state of a ready AMS slot (bridge `TRAY_READY`). */
const TRAY_READY = 11;

/**
 * What the slot sheet offers for an AMS slot: unload when the printer feeds from it, else load into an empty
 * extruder. `null` for the external holder (loaded and unloaded by hand).
 */
export function slotFeed(
  snapshot: PrinterSnapshot,
  slot: BridgeSlot,
  state: ExtendedControlState,
): SlotFeed | null {
  if (slot.external) return null;
  const temperature = slotChangeTemperature(slot);
  const isThis = (unitId: number, tray: number) => unitId === slot.ams_id && tray === slot.tray_id;
  // The bridge starts no change while the AMS reads a tag in any slot (`requireAmsStill`), load or unload.
  const thisReading = snapshot.ams.some((unit) =>
    unit.trays.some((tray) => tray.reading === true && isThis(unit.id, tray.slot)),
  );
  const otherReading = snapshot.ams.some((unit) =>
    unit.trays.some((tray) => tray.reading === true && !isThis(unit.id, tray.slot)),
  );
  if (slot.in_use) {
    // The bridge refuses an unload without the slot's nozzle range (it would not know the temperature).
    const block: SlotFeedBlock | null =
      thisReading || otherReading ? 'amsReading' : temperature === null ? 'noTemperatures' : null;
    return { action: 'unload', enabled: state.feed && block === null, temperature, block };
  }
  const otherAms = snapshot.ams.some((unit) =>
    unit.trays.some((tray) => tray.in_use && !isThis(unit.id, tray.slot)),
  );
  const block: SlotFeedBlock | null =
    snapshot.external_spool?.in_use === true
      ? 'externalLoaded'
      : otherAms
        ? 'unloadFirst'
        : slot.present !== true
          ? 'empty'
          : slot.state !== TRAY_READY || thisReading
            ? 'notReady'
            : otherReading
              ? 'amsReading'
              : temperature === null
                ? 'noTemperatures'
                : null;
  return { action: 'load', enabled: state.feed && block === null, temperature, block };
}
