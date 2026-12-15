// User management (admin): list, create, edit.

import { Boxes, ChevronRight, KeyRound, ShieldCheck, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';
import { readableItemTypes } from '../../shared/permissions';
import type { User } from '../../shared/schemas';
import { useCurrentUser, useUsers } from '../api/queries';
import { EmptyState } from '../components/EmptyState';
import { PageHeader } from '../components/PageHeader';
import { ErrorState } from '../components/QueryState';
import { UserSheet } from '../components/UserSheet';
import { useT } from '../i18n';
import { appName } from '../lib/appConfig';
import { cn } from '../lib/cn';
import { formatRelative } from '../lib/format';

function UserRow({ user, isSelf, onOpen }: { user: User; isSelf: boolean; onOpen: () => void }) {
  const t = useT();
  // Admins have every permission; the badges only tell the granted ones of everybody else.
  const inventoryTypes = user.role === 'admin' ? [] : readableItemTypes(user);
  const tokens = user.role !== 'admin' && user.permissions.includes('api_tokens');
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
            {isSelf && <span className="muted text-xs">{t.users.you}</span>}
            {user.role === 'admin' && (
              <span className="badge bg-accent-100 text-accent-900 dark:bg-accent-950 dark:text-accent-200">
                <ShieldCheck className="size-3.5" aria-hidden />
                {t.common.admin}
              </span>
            )}
            {inventoryTypes.length > 0 && (
              <span className="badge bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                <Boxes className="size-3.5" aria-hidden />
                {t.users.permissionBadgeInventory}:{' '}
                {inventoryTypes.map((type) => t.filter.quick[type]).join(', ')}
              </span>
            )}
            {tokens && (
              <span className="badge bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                <KeyRound className="size-3.5" aria-hidden />
                {t.users.permissionBadgeTokens}
              </span>
            )}
            {!user.active && <span className="badge badge-rejected">{t.users.deactivated}</span>}
          </span>
          <span className="muted block text-xs">
            {t.users.summary(user.open_job_count, user.job_count)} ·{' '}
            {user.last_login_at
              ? t.users.lastLogin(formatRelative(user.last_login_at))
              : t.users.neverLoggedIn}
          </span>
        </span>
        <ChevronRight className="muted size-5 shrink-0" aria-hidden />
      </button>
    </li>
  );
}

export function UsersPage() {
  const t = useT();
  const me = useCurrentUser();
  const { data: users, isPending, isError, error, refetch } = useUsers();
  const [sheet, setSheet] = useState<{ user: User | null } | null>(null);

  return (
    <div className="mx-auto max-w-2xl">
      <title>{`${t.users.title} · ${appName()}`}</title>
      <PageHeader
        title={t.users.title}
        subtitle={users ? t.users.activeCount(users.filter((u) => u.active).length) : undefined}
        actions={
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setSheet({ user: null })}>
            <UserPlus className="size-4" aria-hidden />
            {t.users.new}
          </button>
        }
      />
      <div className="space-y-3 px-3 pb-8 lg:px-6">
        {isPending ? (
          <div className="card h-48 animate-pulse" aria-label={t.users.loading} />
        ) : isError ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : users.length === 0 ? (
          <EmptyState icon={Users} title={t.users.empty} />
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
        <p className="muted px-1 text-sm">{t.users.intro}</p>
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
