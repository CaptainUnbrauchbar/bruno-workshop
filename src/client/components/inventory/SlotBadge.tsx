// The AMS slot a spool sits in (to-do inventory-slot-badge): a badge in accent soft, the colour of the active AMS
// slot (docs/DESIGN.md in the umbrella repo), with the printer pictogram and the slot as the printer view names it.

import { useT } from '../../i18n';
import { cn } from '../../lib/cn';
import { Printer3D } from '../icons';

export function SlotBadge({ label, className }: { label: string; className?: string }) {
  const t = useT();
  const text = t.item.slotBadge(label);
  return (
    <span className={cn('badge shrink-0 bg-accent-soft text-accent-ink', className)} title={text}>
      <Printer3D className="size-3.5 shrink-0" aria-hidden />
      <span aria-hidden>{label}</span>
      <span className="sr-only">{text}</span>
    </span>
  );
}
