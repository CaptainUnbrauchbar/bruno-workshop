import type { ReactNode } from 'react';
import { useT } from '../i18n';
import { BottomSheet } from './BottomSheet';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel: string;
  tone?: 'danger' | 'primary';
  pending?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  tone = 'danger',
  pending = false,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const t = useT();
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <button type="button" className="btn btn-secondary flex-1" onClick={onClose}>
            {t.common.cancel}
          </button>
          <button
            type="button"
            className={`btn flex-1 ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}
            onClick={onConfirm}
            disabled={pending}
          >
            {pending ? t.common.pleaseWait : confirmLabel}
          </button>
        </>
      }
    >
      <div className="text-base text-stone-700 dark:text-stone-300">{message}</div>
    </BottomSheet>
  );
}
