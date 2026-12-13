import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useT } from '../i18n';
import { cn } from '../lib/cn';

interface PageHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Zurück-Ziel, falls es keinen Verlauf innerhalb der App gibt (z. B. nach Deep Link). */
  back?: string;
  actions?: ReactNode;
  sticky?: boolean;
  className?: string;
}

export function BackButton({ fallback, className }: { fallback: string; className?: string }) {
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <button
      type="button"
      className={cn('btn btn-ghost btn-icon', className)}
      aria-label={t.common.back}
      onClick={() => {
        // `default` = erster Eintrag dieser App-Sitzung: dann nicht aus der App heraus navigieren.
        if (location.key !== 'default') void navigate(-1);
        else void navigate(fallback, { replace: true });
      }}
    >
      <ArrowLeft className="size-6" />
    </button>
  );
}

export function PageHeader({ title, subtitle, back, actions, sticky = true, className }: PageHeaderProps) {
  return (
    <header
      className={cn(
        'z-20 flex min-h-14 items-center gap-1 bg-stone-100/90 px-2 backdrop-blur-md lg:min-h-16 lg:px-6 dark:bg-stone-950/90',
        sticky && 'sticky top-0',
        className,
      )}
    >
      {back && <BackButton fallback={back} />}
      <div className={cn('min-w-0 flex-1', !back && 'pl-2 lg:pl-0')}>
        <h1 className="truncate text-xl font-bold lg:text-2xl">{title}</h1>
        {subtitle && <p className="muted truncate text-sm">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
    </header>
  );
}
