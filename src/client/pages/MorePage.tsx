import {
  Braces,
  ChevronRight,
  DatabaseBackup,
  HardDrive,
  KeyRound,
  Languages,
  LogOut,
  Printer,
  ScanQrCode,
  ShieldCheck,
  Tags,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { LANGUAGE_NAMES } from '../../shared/i18n/core';
import { JOB_STATUSES } from '../../shared/jobs';
import { useAuthStatus, useLogout } from '../api/queries';
import { STATUS_ICONS } from '../components/JobBadges';
import { LanguageSheet } from '../components/LanguageSheet';
import { MaintenanceSheet } from '../components/MaintenanceSheet';
import { PinSheet } from '../components/PinSheet';
import { PageHeader } from '../components/PageHeader';
import { PushSettings } from '../components/PushSettings';
import { TokenSettings } from '../components/TokenSettings';
import { ThemeToggle } from '../components/ThemeToggle';
import { useT } from '../i18n';
import { appName } from '../lib/appConfig';
import { cn } from '../lib/cn';
import { INVENTORY_PATHS, TRANSFER_PATH } from '../lib/inventory/routes';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="section-title">{title}</h2>
      {children}
    </section>
  );
}

export function MorePage() {
  const t = useT();
  const { data: auth } = useAuthStatus();
  const user = auth?.user ?? null;
  const logout = useLogout();
  const navigate = useNavigate();
  const [pinOpen, setPinOpen] = useState(false);
  const [languageOpen, setLanguageOpen] = useState(false);
  const [maintenanceOpen, setMaintenanceOpen] = useState(false);
  const rowClass =
    'flex min-h-14 w-full items-center gap-3 px-4 text-left hover:bg-stone-50 dark:hover:bg-stone-800/40';
  const iconClass = 'size-5 text-accent-600 dark:text-accent-400';
  const inventoryLinks: { to: string; icon: LucideIcon; title: string; hint: string }[] = [
    { to: INVENTORY_PATHS.categories, icon: Tags, title: t.categories.title, hint: t.more.categoriesHint },
    { to: INVENTORY_PATHS.labels, icon: Printer, title: t.labels.title, hint: t.more.labelsHint },
    { to: INVENTORY_PATHS.scan, icon: ScanQrCode, title: t.more.scan, hint: t.more.scanHint },
    { to: TRANSFER_PATH, icon: DatabaseBackup, title: t.more.transfer, hint: t.more.transferHint },
  ];

  return (
    <div className="mx-auto max-w-2xl">
      <title>{`${t.more.title} · ${appName()}`}</title>
      <PageHeader title={t.more.title} />
      <div className="space-y-6 px-3 pb-8 lg:px-6">
        <Section title={t.more.account}>
          <div className="card divide-y divide-stone-200 dark:divide-stone-800">
            <div className="flex min-h-16 items-center gap-3 px-4">
              <span className="flex size-10 items-center justify-center rounded-full bg-stone-200 font-bold dark:bg-stone-800">
                {user?.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="flex-1">
                <span className="block font-semibold">{user?.name}</span>
                <span className="muted flex items-center gap-1 text-xs">
                  {user?.role === 'admin' && <ShieldCheck className="size-3.5" aria-hidden />}
                  {user?.role === 'admin' ? t.common.admin : t.more.user}
                </span>
              </span>
            </div>
            <button type="button" className={rowClass} onClick={() => setPinOpen(true)}>
              <KeyRound className={iconClass} aria-hidden />
              <span className="flex-1">
                <span className="block font-medium">{t.more.changePin}</span>
                <span className="muted block text-xs">{t.more.changePinHint}</span>
              </span>
              <ChevronRight className="muted size-5" aria-hidden />
            </button>
            <button type="button" className={rowClass} onClick={() => setLanguageOpen(true)}>
              <Languages className={iconClass} aria-hidden />
              <span className="flex-1">
                <span className="block font-medium">{t.more.language}</span>
                <span className="muted block text-xs">
                  {auth &&
                    (auth.language
                      ? LANGUAGE_NAMES[auth.language]
                      : t.more.languageDefault(LANGUAGE_NAMES[auth.default_language]))}
                </span>
              </span>
              <ChevronRight className="muted size-5" aria-hidden />
            </button>
            <button
              type="button"
              className={rowClass}
              disabled={logout.isPending}
              onClick={() =>
                logout.mutate(undefined, { onSettled: () => void navigate('/login', { replace: true }) })
              }
            >
              <LogOut className="size-5 text-red-600 dark:text-red-400" aria-hidden />
              <span className="flex-1">
                <span className="block font-medium">{t.more.logout}</span>
                <span className="muted block text-xs">{t.more.logoutHint}</span>
              </span>
            </button>
          </div>
        </Section>

        <Section title={t.more.notifications}>
          <PushSettings isAdmin={user?.role === 'admin'} />
        </Section>

        <Section title={t.more.scripts}>
          <TokenSettings />
        </Section>

        {user?.role === 'admin' && (
          <Section title={t.more.admin}>
            <div className="card divide-y divide-stone-200 dark:divide-stone-800">
              <Link to="/admin/users" className={rowClass}>
                <Users className={iconClass} aria-hidden />
                <span className="flex-1">
                  <span className="block font-medium">{t.more.manageUsers}</span>
                  <span className="muted block text-xs">{t.more.manageUsersHint}</span>
                </span>
                <ChevronRight className="muted size-5" aria-hidden />
              </Link>
              <button type="button" className={rowClass} onClick={() => setMaintenanceOpen(true)}>
                <HardDrive className={iconClass} aria-hidden />
                <span className="flex-1">
                  <span className="block font-medium">{t.more.storage}</span>
                  <span className="muted block text-xs">{t.more.storageHint}</span>
                </span>
                <ChevronRight className="muted size-5" aria-hidden />
              </button>
              <a href="/api/openapi.json" target="_blank" rel="noreferrer" className={rowClass}>
                <Braces className={iconClass} aria-hidden />
                <span className="flex-1">
                  <span className="block font-medium">{t.more.apiDocs}</span>
                  <span className="muted block text-xs">{t.more.apiDocsHint}</span>
                </span>
              </a>
            </div>
          </Section>
        )}

        {user?.role === 'admin' && (
          // Categories, labels and the scanner are also tabs of the inventory section; only this list leads
          // to the import.
          <Section title={t.more.inventory}>
            <div className="card divide-y divide-stone-200 dark:divide-stone-800">
              {inventoryLinks.map(({ to, icon: Icon, title, hint }) => (
                <Link key={to} to={to} className={rowClass}>
                  <Icon className={iconClass} aria-hidden />
                  <span className="flex-1">
                    <span className="block font-medium">{title}</span>
                    <span className="muted block text-xs">{hint}</span>
                  </span>
                  <ChevronRight className="muted size-5" aria-hidden />
                </Link>
              ))}
            </div>
          </Section>
        )}

        <Section title={t.more.appearance}>
          <ThemeToggle />
        </Section>

        <Section title={t.more.howItWorks}>
          <ol className="card divide-y divide-stone-200 dark:divide-stone-800">
            {JOB_STATUSES.map((status) => {
              const Icon = STATUS_ICONS[status];
              return (
                <li key={status} className="flex gap-3 px-4 py-3">
                  <span className={cn('badge size-8 shrink-0 justify-center p-0', `badge-${status}`)}>
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <span>
                    <span className="block font-medium">{t.api.status[status]}</span>
                    <span className="muted block text-sm">{t.more.statusHelp[status]}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        </Section>

        <p className="muted px-1 text-xs">{appName()}</p>
      </div>
      <PinSheet open={pinOpen} onClose={() => setPinOpen(false)} />
      <LanguageSheet open={languageOpen} onClose={() => setLanguageOpen(false)} />
      <MaintenanceSheet open={maintenanceOpen} onClose={() => setMaintenanceOpen(false)} />
    </div>
  );
}
