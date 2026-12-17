import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}

/** A dashed box (radius 8) with a muted icon, one line in ink and one hint, optionally a button. */
export function EmptyState({ icon: Icon, title, children, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center rounded-card border border-dashed border-line-strong px-6 py-12 text-center">
      <Icon className="mb-3 size-6 text-muted" aria-hidden />
      <h2 className="text-[15px] font-medium">{title}</h2>
      {children && <div className="muted mt-1 max-w-sm text-[13px]">{children}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
