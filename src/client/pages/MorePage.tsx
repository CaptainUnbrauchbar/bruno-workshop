import {
  Braces,
  ChevronRight,
  DatabaseBackup,
  Download,
  KeyRound,
  LogOut,
  Printer,
  ScanQrCode,
  Tags,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatNumber } from '../../shared/format';
import { useAuthStatus, useItems, useLocations, useLogout } from '../api/queries';
import { BackupSheet } from '../components/BackupSheet';
import { PageHeader } from '../components/PageHeader';
import { PasswordSheet } from '../components/PasswordSheet';
import { ThemeToggle } from '../components/ThemeToggle';
import { TokenSettings } from '../components/TokenSettings';
import { APP_NAME } from '../lib/appConfig';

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
  const { data: items = [] } = useItems();
  const { data: locations = [] } = useLocations();
  const low = items.filter((i) => i.is_low).length;
  const filaments = items.filter((i) => i.item_type === 'filament').length;
  const { data: auth } = useAuthStatus();
  const logout = useLogout();
  const navigate = useNavigate();
  const [backupsOpen, setBackupsOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const rowClass = 'flex min-h-14 items-center gap-3 px-4 hover:bg-stone-50 dark:hover:bg-stone-800/40';

  return (
    <div className="mx-auto max-w-2xl">
      <title>{`Mehr · ${APP_NAME}`}</title>
      <PageHeader title="Mehr" />
      <div className="space-y-6 px-3 pb-8 lg:px-6">
        <Section title="Darstellung">
          <ThemeToggle />
        </Section>

        <Section title="Überblick">
          <dl className="card grid grid-cols-2 gap-px overflow-hidden bg-stone-200 sm:grid-cols-4 dark:bg-stone-800">
            {[
              ['Teile', items.length],
              ['davon Filamente', filaments],
              ['Bald leer', low],
              ['Lagerorte', locations.length],
            ].map(([label, value]) => (
              <div key={label} className="bg-white p-3 dark:bg-stone-900">
                <dt className="muted text-xs">{label}</dt>
                <dd className="text-2xl font-bold tabular-nums">{formatNumber(Number(value))}</dd>
              </div>
            ))}
          </dl>
        </Section>

        <Section title="Werkzeuge">
          <div className="card divide-y divide-stone-200 dark:divide-stone-800">
            <Link to="/categories" className={rowClass}>
              <Tags className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
              <span className="flex-1">
                <span className="block font-medium">Kategorien</span>
                <span className="muted block text-xs">Felder für neue Teile anlegen und ändern</span>
              </span>
              <ChevronRight className="muted size-5" aria-hidden />
            </Link>
            <Link to="/print-labels" className={rowClass}>
              <Printer className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
              <span className="flex-1">
                <span className="block font-medium">Etiketten drucken</span>
                <span className="muted block text-xs">
                  QR-Etiketten für Teile und Orte, A4 oder Etikettendrucker
                </span>
              </span>
              <ChevronRight className="muted size-5" aria-hidden />
            </Link>
            <Link to="/scan" className={rowClass}>
              <ScanQrCode className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
              <span className="flex-1">
                <span className="block font-medium">QR-Code scannen</span>
                <span className="muted block text-xs">Etikett scannen und Teil oder Ort öffnen</span>
              </span>
              <ChevronRight className="muted size-5" aria-hidden />
            </Link>
          </div>
        </Section>

        <Section title="Daten">
          <div className="card divide-y divide-stone-200 dark:divide-stone-800">
            <button
              type="button"
              className={`${rowClass} w-full text-left`}
              onClick={() => setBackupsOpen(true)}
            >
              <DatabaseBackup className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
              <span className="flex-1">
                <span className="block font-medium">Backups</span>
                <span className="muted block text-xs">Jeden Sonntag automatisch, die letzten 5 bleiben</span>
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
                <span className="block font-medium">Aktuellen Stand herunterladen</span>
                <span className="muted block text-xs">Alle Orte, Kategorien und Teile als JSON-Datei</span>
              </span>
            </a>
          </div>
        </Section>

        <Section title="Für Skripte und KI-Agenten">
          <TokenSettings />
          <a href="/api/openapi.json" target="_blank" rel="noreferrer" className={`card ${rowClass}`}>
            <Braces className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
            <span className="flex-1">
              <span className="block font-medium">API-Beschreibung</span>
              <span className="muted block text-xs">OpenAPI, KI-Agenten können sie direkt lesen</span>
            </span>
          </a>
        </Section>

        {auth?.auth_required && (
          <Section title="Konto">
            <div className="card divide-y divide-stone-200 dark:divide-stone-800">
              <button
                type="button"
                className={`${rowClass} w-full text-left`}
                onClick={() => setPasswordOpen(true)}
              >
                <KeyRound className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
                <span className="flex-1">
                  <span className="block font-medium">Passwort ändern</span>
                  <span className="muted block text-xs">Neues Passwort setzen, andere Geräte abmelden</span>
                </span>
                <ChevronRight className="muted size-5" aria-hidden />
              </button>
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
                  <span className="block font-medium">Abmelden</span>
                  <span className="muted block text-xs">
                    Dieses Gerät abmelden und den Offline-Speicher leeren
                  </span>
                </span>
              </button>
            </div>
          </Section>
        )}

        <p className="muted px-1 text-xs">{APP_NAME}</p>
      </div>
      <BackupSheet open={backupsOpen} onClose={() => setBackupsOpen(false)} />
      <PasswordSheet open={passwordOpen} onClose={() => setPasswordOpen(false)} />
    </div>
  );
}
