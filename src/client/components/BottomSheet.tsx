// Bottom sheet on the phone, centred dialog on the desktop. Based on <dialog> (focus trap, Esc,
// backdrop) – no window.confirm/alert.
//
// Rendered through a portal directly under <body>: a sheet with its own <form> often sits inside a form of
// the page (for example "create a new location" in the item form of the inventory). The browser submits
// nested forms natively and reloads the page.

import { X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n';

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}

export function BottomSheet({ open, onClose, title, description, children, footer }: BottomSheetProps) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // Counts the closes of the dialog, so that the effect opens it again when the browser closed it by itself
  // while the page keeps it open.
  const [closes, setCloses] = useState(0);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // showModal() focuses the first focusable element (the close button). Input fields with
      // data-autofocus get the focus instead – React does not write autoFocus into the DOM.
      dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    } else if (!open && dialog.open) dialog.close();
  }, [open, closes]);

  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // Esc asks the page like the close button and the backdrop do: a sheet the page keeps open (a request on
      // the way) stays open.
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={() => {
        onClose();
        // The browser may still close it by itself (Esc pressed again without a click in between).
        setCloses((count) => count + 1);
      }}
      // React events still bubble through the component tree despite the portal: keep a submit inside the
      // sheet away from a form around it.
      onSubmit={(event) => event.stopPropagation()}
      onClick={(event) => {
        // A click on the dimmed backdrop closes it.
        if (event.target === event.currentTarget) onClose();
      }}
      className="m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-hidden rounded-t-3xl border-0 bg-surface p-0 text-ink shadow-pop lg:m-auto lg:max-w-lg lg:rounded-3xl"
    >
      {open && (
        <div className="flex max-h-[92dvh] flex-col">
          <div className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-line-strong lg:hidden" />
          <header className="flex shrink-0 items-start gap-2 px-5 pt-3 pb-2 lg:pt-5">
            <div className="min-w-0 flex-1">
              <h2 id={titleId} className="text-lg font-semibold">
                {title}
              </h2>
              {description && <div className="muted mt-0.5 text-sm">{description}</div>}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="btn btn-ghost btn-icon -mt-1 -mr-3"
              aria-label={t.common.close}
            >
              <X className="size-5" />
            </button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">{children}</div>
          {footer && (
            <footer className="flex shrink-0 gap-2 border-t border-stone-200 px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] dark:border-stone-800">
              {footer}
            </footer>
          )}
        </div>
      )}
    </dialog>,
    document.body,
  );
}
