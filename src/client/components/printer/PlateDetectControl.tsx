// “Detect plate” under the plate type select of the plate card (to-do `plate-detection-pwa`): the plate the printer's
// camera saw last, and a camera scan of the plate (`POST /api/plate/detect`) while the printer is idle and the plate
// is confirmed clear. The scan homes the printer and moves the bed for about a minute: it runs behind a
// confirmation, and the card keeps the plate type select disabled meanwhile.

import { LoaderCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { BridgeJob, BridgePlateStatus, PrinterSnapshot } from '../../../shared/bridge';
import { useT } from '../../i18n';
import { canDetectPlate, detectedPlateHint } from '../../lib/plateDetection';
import { ConfirmDialog } from '../ConfirmDialog';

interface PlateDetectControlProps {
  snapshot: PrinterSnapshot | undefined;
  plate: BridgePlateStatus;
  activeJob: BridgeJob | null;
  /** A scan runs. */
  pending: boolean;
  /** Another plate action runs (the plate type is being saved). */
  busy: boolean;
  /** Runs the scan and reports its result or error itself. */
  onDetect: () => Promise<void>;
  /** Tells whether the scan's confirmation is open (the queue then opens no plate sheet over it). */
  onConfirmOpenChange?: (open: boolean) => void;
}

export function PlateDetectControl({
  snapshot,
  plate,
  activeJob,
  pending,
  busy,
  onDetect,
  onConfirmOpenChange,
}: PlateDetectControlProps) {
  const t = useT();
  const q = t.bridgeQueue;
  const [confirmOpen, setConfirmOpen] = useState(false);
  const hint = detectedPlateHint(snapshot, t);
  const availability = canDetectPlate(snapshot, plate, activeJob, t);
  // While a scan runs the printer moves and may not look idle: the button stays, busy.
  const showButton = availability.visible || pending;
  const reason = !pending && !availability.enabled ? availability.reason : null;
  // Shown only while the control is: with neither hint nor button the dialog is gone as well.
  const confirmShown = confirmOpen && (hint !== null || showButton);
  useEffect(() => {
    onConfirmOpenChange?.(confirmShown);
  }, [confirmShown, onConfirmOpenChange]);
  useEffect(() => () => onConfirmOpenChange?.(false), [onConfirmOpenChange]);

  if (!hint && !showButton) return null;

  const start = () => {
    setConfirmOpen(false);
    void onDetect();
  };

  return (
    <div className="mt-2 flex flex-col items-start gap-2">
      {hint && <p className="m-0 text-xs text-ink-2">{hint}</p>}
      {showButton && (
        <button
          type="button"
          className="btn btn-secondary min-h-11 w-full sm:w-auto"
          disabled={pending || busy || !availability.enabled}
          aria-describedby={reason ? 'bridge-plate-detect-hint' : undefined}
          onClick={() => setConfirmOpen(true)}
        >
          {pending && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
          {pending ? q.detectScanning : q.detectPlate}
        </button>
      )}
      {showButton && reason && (
        <p id="bridge-plate-detect-hint" className="muted m-0 text-xs">
          {reason}
        </p>
      )}
      <ConfirmDialog
        open={confirmOpen}
        title={q.detectConfirmTitle}
        message={q.detectConfirmText}
        confirmLabel={q.detectConfirmSubmit}
        tone="primary"
        onConfirm={start}
        onClose={() => setConfirmOpen(false)}
      />
    </div>
  );
}
