// The run-out prompt of a release (to-do `release-runout-prompt`): the app's confirm dialog with one line per spool
// the job is expected to empty – the spool in its colour, the slot, the filament, what is left and what the queue
// needs – and that the spool can be swapped during the print; a spool that only falls short of the bridge's reserve
// is worded as tight. Texts and order: `client/lib/runoutPrompt.ts`.

import type { BridgeRunoutForecast, PrinterSnapshot } from '../../../shared/bridge';
import { useLanguage, useT } from '../../i18n';
import { runoutLines, runoutTitle } from '../../lib/runoutPrompt';
import { ConfirmDialog } from '../ConfirmDialog';
import { SpoolSwatch } from './SpoolSwatch';

/** An open prompt: the forecast and whether the release starts the job at once (the plate sheet). */
export interface RunoutPromptState {
  runout: BridgeRunoutForecast[];
  action: 'release' | 'start';
}

export function RunoutPrompt({
  prompt,
  snapshot,
  onAnswer,
}: {
  prompt: RunoutPromptState | null;
  snapshot: PrinterSnapshot | undefined;
  /** `true` for "Release anyway", `false` for Cancel (also Esc, the backdrop and the close button). */
  onAnswer: (confirmed: boolean) => void;
}) {
  const t = useT();
  const lang = useLanguage();
  const texts = t.bridgeQueue.runout;
  const lines = prompt ? runoutLines(prompt.runout, snapshot, t, lang) : [];
  return (
    <ConfirmDialog
      open={prompt !== null}
      title={prompt ? runoutTitle(prompt.runout, t) : texts.title}
      message={
        <div className="flex flex-col gap-3">
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {lines.map((line) => (
              <li key={line.key} className="flex items-start gap-2.5">
                <SpoolSwatch
                  color={line.color}
                  empty={false}
                  label={line.color ? t.printer.color(line.color) : t.printer.colorUnknown}
                  className="mt-0.5 size-5"
                />
                <span className="min-w-0 flex-1">{line.text}</span>
              </li>
            ))}
          </ul>
          <p className="m-0">{texts.note}</p>
        </div>
      }
      confirmLabel={prompt?.action === 'start' ? texts.confirmStart : texts.confirmRelease}
      tone="primary"
      onConfirm={() => onAnswer(true)}
      onClose={() => onAnswer(false)}
    />
  );
}
