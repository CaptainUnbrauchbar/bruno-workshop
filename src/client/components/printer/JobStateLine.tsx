// The first line of the printer view's job card: the printer's state or the stage it is in, and since when it works.
// One line whatever the stage (a long one is cut with an ellipsis, its full words in the title): the stages change
// often while preparing, and a header that wrapped would move everything below it (360 px, `app-printer-view-jumps`).

import type { Light } from '../../lib/printer';
import { MachineLight } from './MachineLight';

export function JobStateLine({ light, text, since }: { light: Light; text: string; since: string | null }) {
  return (
    <div className="flex min-w-0 flex-nowrap items-center justify-between gap-3">
      <MachineLight light={light} className="min-w-0">
        <span className="truncate" title={text}>
          {text}
        </span>
      </MachineLight>
      {since && <span className="figure muted shrink-0 text-xs whitespace-nowrap">{since}</span>}
    </div>
  );
}
