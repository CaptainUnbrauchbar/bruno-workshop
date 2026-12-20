// The first line of the printer view's job card: the printer's state – while it works on a print its phase
// (`[almost done]`, owner's variant C of 2026-12-19) with the stage beside it outside the brackets – and since when it
// works. One line whatever the stage (a long one is cut with an ellipsis, its full words in the title): the stages
// change often while preparing, and a header that wrapped would move everything below it (360 px,
// `app-printer-view-jumps`).

import { cn } from '../../lib/cn';
import type { Light } from '../../lib/printer';
import { MachineLight } from './MachineLight';

export function JobStateLine({
  light,
  text,
  detail = null,
  since,
}: {
  light: Light;
  text: string;
  /** The stage beside the state ("Purifying the chamber air"); `null` for none. */
  detail?: string | null;
  since: string | null;
}) {
  return (
    <div className="flex min-w-0 flex-nowrap items-center justify-between gap-3">
      <span className="flex min-w-0 items-baseline gap-2">
        <MachineLight light={light} className={cn('min-w-0', detail && 'shrink-0')}>
          <span className="truncate" title={text}>
            {text}
          </span>
        </MachineLight>
        {detail && (
          <span className="truncate text-sm text-ink-2" title={detail}>
            {detail}
          </span>
        )}
      </span>
      {since && <span className="figure muted shrink-0 text-xs whitespace-nowrap">{since}</span>}
    </div>
  );
}
