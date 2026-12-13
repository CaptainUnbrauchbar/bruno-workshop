import { Braces, ChevronRight, HardDrive, KeyRound, LogOut, ShieldCheck, Users } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { JOB_STATUSES, STATUS_LABELS, type JobStatus } from '../../shared/jobs';
import { useCurrentUser, useLogout } from '../api/queries';
import { STATUS_ICONS } from '../components/JobBadges';
import { MaintenanceSheet } from '../components/MaintenanceSheet';
import { PinSheet } from '../components/PinSheet';
import { PageHeader } from '../components/PageHeader';
import { PushSettings } from '../components/PushSettings';
import { TokenSettings } from '../components/TokenSettings';
import { ThemeToggle } from '../components/ThemeToggle';
import { cn } from '../lib/cn';
import { APP_NAME } from '../lib/appConfig';

const STATUS_HELP: Record<JobStatus, string> = {
  queued: 'Dein Auftrag steht in der Schlange. Solange kannst du ihn noch ändern oder zurückziehen.',
  printing: 'Läuft gerade auf dem Drucker.',
  done: 'Fertig gedruckt – bitte abholen.',
  picked_up:
    'Erledigt. Der Auftrag bleibt in deinem Archiv, angehängte Dateien werden nach 90 Tagen gelöscht.',
  rejected: 'Geht so nicht. Der Verlauf sagt, warum – antworte dort, wenn du Fragen hast.',
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="section-title">{title}</h2>
      {children}
    </section>
  );
}

export function MorePage() {
  const user = useCurrentUser();
  const logout = useLogout();
  const navigate = useNavigate();
  const [pinOpen, setPinOpen] = useState(false);
  const [maintenanceOpen, setMaintenanceOpen] = useState(false);
  const rowClass =
    'flex min-h-14 w-full items-center gap-3 px-4 text-left hover:bg-stone-50 dark:hover:bg-stone-800/40';
  const iconClass = 'size-5 text-accent-600 dark:text-accent-400';

  return (
    <div className="mx-auto max-w-2xl">
      <title>{`Mehr · ${APP_NAME}`}</title>
      <PageHeader title="Mehr" />
      <div className="space-y-6 px-3 pb-8 lg:px-6">
        <Section title="Konto">
          <div className="card divide-y divide-stone-200 dark:divide-stone-800">
            <div className="flex min-h-16 items-center gap-3 px-4">
              <span className="flex size-10 items-center justify-center rounded-full bg-stone-200 font-bold dark:bg-stone-800">
                {user?.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="flex-1">
                <span className="block font-semibold">{user?.name}</span>
                <span className="muted flex items-center gap-1 text-xs">
                  {user?.role === 'admin' && <ShieldCheck className="size-3.5" aria-hidden />}
                  {user?.role === 'admin' ? 'Admin' : 'Nutzer'}
                </span>
              </span>
            </div>
            <button type="button" className={rowClass} onClick={() => setPinOpen(true)}>
              <KeyRound className={iconClass} aria-hidden />
              <span className="flex-1">
                <span className="block font-medium">PIN ändern</span>
                <span className="muted block text-xs">Andere Geräte werden dabei abgemeldet</span>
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
                <span className="block font-medium">Abmelden</span>
                <span className="muted block text-xs">
                  Dieses Gerät abmelden und den Offline-Speicher leeren
                </span>
              </span>
            </button>
          </div>
        </Section>

        <Section title="Benachrichtigungen">
          <PushSettings isAdmin={user?.role === 'admin'} />
        </Section>

        <Section title="Für Skripte und KI-Agenten">
          <TokenSettings />
        </Section>

        {user?.role === 'admin' && (
          <Section title="Verwaltung">
            <div className="card divide-y divide-stone-200 dark:divide-stone-800">
              <Link to="/admin/users" className={rowClass}>
                <Users className={iconClass} aria-hidden />
                <span className="flex-1">
                  <span className="block font-medium">Nutzer verwalten</span>
                  <span className="muted block text-xs">Zugänge anlegen, PIN zurücksetzen, sperren</span>
                </span>
                <ChevronRight className="muted size-5" aria-hidden />
              </Link>
              <button type="button" className={rowClass} onClick={() => setMaintenanceOpen(true)}>
                <HardDrive className={iconClass} aria-hidden />
                <span className="flex-1">
                  <span className="block font-medium">Speicher & Backups</span>
                  <span className="muted block text-xs">Dateien aufräumen, Backups herunterladen</span>
                </span>
                <ChevronRight className="muted size-5" aria-hidden />
              </button>
              <a href="/api/openapi.json" target="_blank" rel="noreferrer" className={rowClass}>
                <Braces className={iconClass} aria-hidden />
                <span className="flex-1">
                  <span className="block font-medium">API-Beschreibung</span>
                  <span className="muted block text-xs">OpenAPI für Skripte und KI-Agenten</span>
                </span>
              </a>
            </div>
          </Section>
        )}

        <Section title="Darstellung">
          <ThemeToggle />
        </Section>

        <Section title="So läuft’s">
          <ol className="card divide-y divide-stone-200 dark:divide-stone-800">
            {JOB_STATUSES.map((status) => {
              const Icon = STATUS_ICONS[status];
              return (
                <li key={status} className="flex gap-3 px-4 py-3">
                  <span className={cn('badge size-8 shrink-0 justify-center p-0', `badge-${status}`)}>
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <span>
                    <span className="block font-medium">{STATUS_LABELS[status]}</span>
                    <span className="muted block text-sm">{STATUS_HELP[status]}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        </Section>

        <p className="muted px-1 text-xs">{APP_NAME}</p>
      </div>
      <PinSheet open={pinOpen} onClose={() => setPinOpen(false)} />
      <MaintenanceSheet open={maintenanceOpen} onClose={() => setMaintenanceOpen(false)} />
    </div>
  );
}
