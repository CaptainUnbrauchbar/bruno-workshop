// Job choice of the "Plate is clear" sheet (to-do `plate-confirm-and-start`): "only confirm the plate" (the default)
// or one queued job on hold whose pre-flight passed, released first and started by the bridge right after the
// confirmation. Native radio buttons; each tile is clickable as a whole and its pre-flight warnings describe it.

import { AlertTriangle } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import type { BridgeJob } from '../../../shared/bridge';
import { useLanguage, useT } from '../../i18n';
import type { BridgeSettings } from '../../lib/bridge';
import { cn } from '../../lib/cn';
import { startOptionFacts } from '../../lib/plateConfirmStart';
import { BridgeThumbnail } from './BridgeThumbnail';

interface PlateConfirmJobPickerProps {
  /** The startable jobs (`startableJobs`), in queue order. */
  jobs: readonly BridgeJob[];
  /** The picked job; `null` = only confirm the plate. */
  pickedId: number | null;
  settings: BridgeSettings;
  disabled: boolean;
  onPick: (id: number | null) => void;
}

export function PlateConfirmJobPicker({
  jobs,
  pickedId,
  settings,
  disabled,
  onPick,
}: PlateConfirmJobPickerProps) {
  const t = useT();
  const lang = useLanguage();
  const q = t.bridgeQueue;
  const group = useId();

  return (
    <fieldset className="flex flex-col gap-2 border-0 p-0" disabled={disabled}>
      <legend className="lbl mb-2">{q.plateConfirmStartLabel}</legend>

      <StartOption group={group} checked={pickedId === null} onPick={() => onPick(null)}>
        {q.plateConfirmOnly}
        <span className="muted block text-xs font-normal">{q.plateConfirmOnlyHint}</span>
      </StartOption>

      {jobs.map((job) => {
        const facts = startOptionFacts(job, t, lang);
        return (
          <StartOption
            key={job.id}
            group={group}
            checked={pickedId === job.id}
            onPick={() => onPick(job.id)}
            leading={
              <BridgeThumbnail
                settings={settings}
                jobId={job.id}
                hasThumbnail={job.has_thumbnail}
                alt=""
                className="size-12"
              />
            }
            warnings={job.preflight_result?.warnings.map((warning) => warning.message) ?? []}
          >
            <span className="break-words">{job.filename}</span>
            {facts.length > 0 && (
              <span className="figure muted block text-xs font-normal">{facts.join(' · ')}</span>
            )}
          </StartOption>
        );
      })}
    </fieldset>
  );
}

interface StartOptionProps {
  group: string;
  checked: boolean;
  onPick: () => void;
  /** The label: what the option is, in one or two lines. */
  children: ReactNode;
  leading?: ReactNode;
  /** Non-blocking pre-flight warnings, shown below the label and read as its description. */
  warnings?: readonly string[];
}

function StartOption({ group, checked, onPick, children, leading, warnings = [] }: StartOptionProps) {
  const id = useId();
  const warningsId = useId();
  return (
    <div
      className={cn(
        // Radio tile: selected = 1.5 px mark border on accent soft (the padding keeps the content in place).
        'relative flex min-h-11 items-start gap-3 rounded-field border transition-colors',
        checked
          ? 'border-[1.5px] border-mark bg-accent-soft px-[13.5px] py-[9.5px]'
          : 'border-line bg-surface px-3.5 py-2.5 hover:bg-raised',
      )}
    >
      <input
        id={id}
        type="radio"
        name={group}
        className="mt-0.5 size-5 shrink-0 accent-(--accent)"
        checked={checked}
        aria-describedby={warnings.length > 0 ? warningsId : undefined}
        onChange={onPick}
      />
      {leading}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {/* The label covers the whole tile (::after), so a tap anywhere on it picks the option. */}
        <label
          htmlFor={id}
          className="cursor-pointer text-sm leading-snug font-medium text-ink select-none after:absolute after:inset-0 after:content-['']"
        >
          {children}
        </label>
        {warnings.length > 0 && (
          <ul id={warningsId} className="m-0 flex list-none flex-col gap-1 p-0 text-xs text-ink">
            {warnings.map((warning, idx) => (
              <li key={`${idx}-${warning}`} className="flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
                <span className="min-w-0 break-words">{warning}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
