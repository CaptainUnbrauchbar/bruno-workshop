// The line under a tray tile (and the external spool): the spool of the app assigned to the slot – its name links
// to the inventory item (same id) – with the grams left, or a hint (unknown Bambu spool, not read yet, none
// assigned), and the button that opens the slot sheet.

import { Pencil } from 'lucide-react';
import { Link } from 'react-router';
import type { BridgeSlot } from '../../../shared/bridge';
import { useLanguage, useT } from '../../i18n';
import { cn } from '../../lib/cn';
import { gramsText, slotSpoolView } from '../../lib/slots';

export function SlotSpoolLine({
  slot,
  label,
  onOpen,
  className,
}: {
  slot: BridgeSlot;
  /** "A1", "External". */
  label: string;
  onOpen: () => void;
  className?: string;
}) {
  const t = useT();
  const lang = useLanguage();
  const s = t.slots;
  const view = slotSpoolView(slot);
  const hintText =
    view.hint === 'unverified'
      ? s.unverified
      : view.hint === 'unknown_bambu'
        ? s.unknownBambu
        : view.hint === 'none'
          ? s.noneAssigned
          : null;
  return (
    <div className={cn('flex min-w-0 items-center gap-1 border-t border-line pt-1.5', className)}>
      <div className="flex min-w-0 flex-1 flex-col text-xs">
        {view.spool ? (
          <>
            <Link
              to={`/item/${view.spool.id}`}
              className="truncate font-medium text-ink hover:underline"
              title={s.openInInventory}
            >
              {view.spool.name}
            </Link>
            <span className="figure muted">{gramsText(view.spool, t, lang)}</span>
          </>
        ) : view.missingSpoolId !== null ? (
          <span className="muted truncate">{s.missingSpool(String(view.missingSpoolId))}</span>
        ) : null}
        {hintText && (view.hint !== 'none' || (!view.spool && view.missingSpoolId === null)) && (
          <span className={cn('truncate', view.hint === 'none' ? 'muted' : 'font-medium text-warn')}>
            {hintText}
          </span>
        )}
      </div>
      <button
        type="button"
        className="btn btn-ghost btn-sm btn-icon -my-1 -mr-1.5 shrink-0"
        aria-label={s.openSlot(label)}
        title={s.openSlot(label)}
        onClick={onOpen}
      >
        <Pencil className="size-4" aria-hidden />
      </button>
    </div>
  );
}
