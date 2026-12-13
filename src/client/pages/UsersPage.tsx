// Nutzerverwaltung (Admin): Liste, anlegen, bearbeiten.

import { ChevronRight, ShieldCheck, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';
import { formatRelative } from '../../shared/format';
import type { User } from '../../shared/schemas';
import { useCurrentUser, useUsers } from '../api/queries';
import { EmptyState } from '../components/EmptyState';
import { PageHeader } from '../components/PageHeader';
import { ErrorState } from '../components/QueryState';
import { UserSheet } from '../components/UserSheet';
import { cn } from '../lib/cn';
import { APP_NAME } from '../lib/appConfig';

function UserRow({ user, isSelf, onOpen }: { user: User; isSelf: boolean; onOpen: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          'flex min-h-16 w-full items-center gap-3 px-4 py-2 text-left hover:bg-stone-50 dark:hover:bg-stone-800/40',
          !user.active && 'opacity-60',
        )}
      >
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-stone-200 font-bold dark:bg-stone-800">
          {user.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="truncate font-semibold">{user.name}</span>
            {isSelf && <span className="muted text-xs">(du)</span>}
            {user.role === 'admin' && (
              <span className="badge bg-accent-100 text-accent-900 dark:bg-accent-950 dark:text-accent-200">
                <ShieldCheck className="size-3.5" aria-hidden />
                Admin
              </span>
            )}
            {!user.active && <span className="badge badge-rejected">Deaktiviert</span>}
          </span>
          <span className="muted block text-xs">
            {user.open_job_count} offen · {user.job_count} gesamt ·{' '}
            {user.last_login_at
              ? `zuletzt angemeldet ${formatRelative(user.last_login_at)}`
              : 'noch nie angemeldet'}
          </span>
        </span>
        <ChevronRight className="muted size-5 shrink-0" aria-hidden />
      </button>
    </li>
  );
}

export function UsersPage() {
  const me = useCurrentUser();
  const { data: users, isPending, isError, error, refetch } = useUsers();
  const [sheet, setSheet] = useState<{ user: User | null } | null>(null);

  return (
    <div className="mx-auto max-w-2xl">
      <title>{`Nutzer · ${APP_NAME}`}</title>
      <PageHeader
        title="Nutzer"
        subtitle={users ? `${users.filter((u) => u.active).length} aktiv` : undefined}
        actions={
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setSheet({ user: null })}>
            <UserPlus className="size-4" aria-hidden />
            Neu
          </button>
        }
      />
      <div className="space-y-3 px-3 pb-8 lg:px-6">
        {isPending ? (
          <div className="card h-48 animate-pulse" aria-label="Lade Nutzer …" />
        ) : isError ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : users.length === 0 ? (
          <EmptyState icon={Users} title="Noch keine Nutzer" />
        ) : (
          <ul className="card divide-y divide-stone-200 overflow-hidden dark:divide-stone-800">
            {users.map((user) => (
              <UserRow
                key={user.id}
                user={user}
                isSelf={user.id === me?.id}
                onOpen={() => setSheet({ user })}
              />
            ))}
          </ul>
        )}
        <p className="muted px-1 text-sm">
          Leg für jede Person einen Zugang mit Name und PIN an und gib ihn weiter. Jede Person sieht nur ihre
          eigenen Aufträge; Admins sehen alles.
        </p>
      </div>
      <UserSheet
        open={sheet !== null}
        onClose={() => setSheet(null)}
        user={sheet?.user ?? null}
        currentUserId={me?.id ?? 0}
      />
    </div>
  );
}
