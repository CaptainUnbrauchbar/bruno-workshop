import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useT } from '../i18n';
import { cn } from '../lib/cn';

interface PageHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Target of “back” if there is no history within the app (after a deep link, for example). */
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
        // `default` = first entry of this app session: then do not navigate out of the app.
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
        'z-20 flex min-h-16 items-center gap-1 bg-ground/90 px-2 backdrop-blur-md lg:min-h-20 lg:px-6',
        sticky && 'sticky top-0',
        className,
      )}
    >
      {back && <BackButton fallback={back} />}
      <div className={cn('min-w-0 flex-1', !back && 'pl-2 lg:pl-0')}>
        <h1 className="truncate text-[1.375rem] leading-tight font-semibold tracking-[-0.01em] lg:text-2xl">
          {title}
        </h1>
        {/* Pages of the main navigation (no back button) keep the line even without a subtitle or while it
            loads: their titles then stand at the same height on every page. */}
        {subtitle ? (
          <p className="muted truncate text-sm">{subtitle}</p>
        ) : (
          !back && (
            <p className="text-sm" aria-hidden>
              {'\u00a0'}
            </p>
          )
        )}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
    </header>
  );
}
