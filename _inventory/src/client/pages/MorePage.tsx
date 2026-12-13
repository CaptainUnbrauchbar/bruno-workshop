import {
  Braces,
  ChevronRight,
  DatabaseBackup,
  Download,
  KeyRound,
  Languages,
  LogOut,
  Printer,
  ScanQrCode,
  Tags,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuthStatus, useItems, useLocations, useLogout } from '../api/queries';
import { BackupSheet } from '../components/BackupSheet';
import { LanguageSheet, useLanguageLabel } from '../components/LanguageSheet';
import { PageHeader } from '../components/PageHeader';
import { PasswordSheet } from '../components/PasswordSheet';
import { ThemeToggle } from '../components/ThemeToggle';
import { TokenSettings } from '../components/TokenSettings';
import { appName, useT } from '../i18n';
import { DEFAULT_LANGUAGE } from '../lib/appConfig';
import { formatNumber } from '../lib/format';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="px-1 text-sm font-semibold tracking-wide text-stone-500 uppercase dark:text-stone-400">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function MorePage() {
  const t = useT();
  const { data: items = [] } = useItems();
  const { data: locations = [] } = useLocations();
  const low = items.filter((i) => i.is_low).length;
  const filaments = items.filter((i) => i.item_type === 'filament').length;
  const { data: auth } = useAuthStatus();
  const logout = useLogout();
  const navigate = useNavigate();
  const [backupsOpen, setBackupsOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [languageOpen, setLanguageOpen] = useState(false);
  const defaultLanguage = auth?.default_language ?? DEFAULT_LANGUAGE;
  const languageLabel = useLanguageLabel(defaultLanguage);
  const rowClass = 'flex min-h-14 items-center gap-3 px-4 hover:bg-stone-50 dark:hover:bg-stone-800/40';

  return (
    <div className="mx-auto max-w-2xl">
      <title>{`${t.more.title} · ${appName()}`}</title>
      <PageHeader title={t.more.title} />
      <div className="space-y-6 px-3 pb-8 lg:px-6">
        <Section title={t.theme.label}>
          <ThemeToggle />
        </Section>

        <Section title={t.more.overview}>
          <dl className="card grid grid-cols-2 gap-px overflow-hidden bg-stone-200 sm:grid-cols-4 dark:bg-stone-800">
            {[
              [t.more.stats.items, items.length],
              [t.more.stats.filaments, filaments],
              [t.more.stats.low, low],
              [t.more.stats.locations, locations.length],
            ].map(([label, value]) => (
              <div key={label} className="bg-white p-3 dark:bg-stone-900">
                <dt className="muted text-xs">{label}</dt>
                <dd className="text-2xl font-bold tabular-nums">{formatNumber(Number(value))}</dd>
              </div>
            ))}
          </dl>
        </Section>

        <Section title={t.more.tools}>
          <div className="card divide-y divide-stone-200 dark:divide-stone-800">
            <Link to="/categories" className={rowClass}>
              <Tags className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
              <span className="flex-1">
                <span className="block font-medium">{t.categories.title}</span>
                <span className="muted block text-xs">{t.more.categoriesHint}</span>
              </span>
              <ChevronRight className="muted size-5" aria-hidden />
            </Link>
            <Link to="/print-labels" className={rowClass}>
              <Printer className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
              <span className="flex-1">
                <span className="block font-medium">{t.labels.title}</span>
                <span className="muted block text-xs">{t.more.labelsHint}</span>
              </span>
              <ChevronRight className="muted size-5" aria-hidden />
            </Link>
            <Link to="/scan" className={rowClass}>
              <ScanQrCode className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
              <span className="flex-1">
                <span className="block font-medium">{t.more.scan}</span>
                <span className="muted block text-xs">{t.more.scanHint}</span>
              </span>
              <ChevronRight className="muted size-5" aria-hidden />
            </Link>
          </div>
        </Section>

        <Section title={t.more.data}>
          <div className="card divide-y divide-stone-200 dark:divide-stone-800">
            <button
              type="button"
              className={`${rowClass} w-full text-left`}
              onClick={() => setBackupsOpen(true)}
            >
              <DatabaseBackup className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
              <span className="flex-1">
                <span className="block font-medium">{t.backups.title}</span>
                <span className="muted block text-xs">{t.more.backupsHint}</span>
              </span>
              <ChevronRight className="muted size-5" aria-hidden />
            </button>
            <a
              href="/api/export"
              download
              className="flex min-h-14 items-center gap-3 px-4 hover:bg-stone-50 dark:hover:bg-stone-800/40"
            >
              <Download className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
              <span className="flex-1">
                <span className="block font-medium">{t.more.export}</span>
                <span className="muted block text-xs">{t.more.exportHint}</span>
              </span>
            </a>
          </div>
        </Section>

        <Section title={t.more.agents}>
          <TokenSettings />
          <a href="/api/openapi.json" target="_blank" rel="noreferrer" className={`card ${rowClass}`}>
            <Braces className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
            <span className="flex-1">
              <span className="block font-medium">{t.more.apiDocs}</span>
              <span className="muted block text-xs">{t.more.apiDocsHint}</span>
            </span>
          </a>
        </Section>

        <Section title={t.account.title}>
          <div className="card divide-y divide-stone-200 dark:divide-stone-800">
            <button
              type="button"
              className={`${rowClass} w-full text-left`}
              onClick={() => setLanguageOpen(true)}
            >
              <Languages className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
              <span className="flex-1">
                <span className="block font-medium">{t.account.language}</span>
                <span className="muted block text-xs">{languageLabel(auth?.language ?? null)}</span>
              </span>
              <ChevronRight className="muted size-5" aria-hidden />
            </button>
            {auth?.auth_required && (
              <button
                type="button"
                className={`${rowClass} w-full text-left`}
                onClick={() => setPasswordOpen(true)}
              >
                <KeyRound className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
                <span className="flex-1">
                  <span className="block font-medium">{t.password.title}</span>
                  <span className="muted block text-xs">{t.account.passwordHint}</span>
                </span>
                <ChevronRight className="muted size-5" aria-hidden />
              </button>
            )}
            {auth?.auth_required && (
              <button
                type="button"
                className={`${rowClass} w-full text-left`}
                disabled={logout.isPending}
                onClick={() =>
                  logout.mutate(undefined, { onSettled: () => void navigate('/login', { replace: true }) })
                }
              >
                <LogOut className="size-5 text-red-600 dark:text-red-400" aria-hidden />
                <span className="flex-1">
                  <span className="block font-medium">{t.account.logout}</span>
                  <span className="muted block text-xs">{t.account.logoutHint}</span>
                </span>
              </button>
            )}
          </div>
        </Section>

        <p className="muted px-1 text-xs">{appName()}</p>
      </div>
      <BackupSheet open={backupsOpen} onClose={() => setBackupsOpen(false)} />
      <PasswordSheet open={passwordOpen} onClose={() => setPasswordOpen(false)} />
      <LanguageSheet
        open={languageOpen}
        onClose={() => setLanguageOpen(false)}
        value={auth?.language ?? null}
        defaultLanguage={defaultLanguage}
      />
    </div>
  );
}
