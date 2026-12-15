// Frame of the app: tab bar at the bottom (phone), sidebar on the left (desktop), toasts, scroll restoration,
// update and offline notices. The navigation depends on the role and the permissions; without a sign-in it goes to
// the login. Pages for admins (lib/access.ts) show a notice to everybody else instead of the page.

import {
  Boxes,
  Ellipsis,
  Inbox,
  Layers,
  LoaderCircle,
  Plus,
  ShieldCheck,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useEffect } from 'react';
import { Link, Navigate, Outlet, ScrollRestoration, useLocation } from 'react-router';
import { canReadInventory } from '../../shared/permissions';
import type { SessionUser } from '../../shared/schemas';
import { useAllJobs, useAuthStatus, useMyJobs } from '../api/queries';
import { canOpen } from '../lib/access';
import { cn } from '../lib/cn';
import { inventoryListUrl, isInventoryPath } from '../lib/inventory/routes';
import { syncPush } from '../lib/push';
import { preloadInventory } from '../pages/inventory/lazy';
import { AdminOnlyNotice } from './AdminOnlyNotice';
import { AppLogo } from './AppLogo';
import { OfflineBanner, UpdatePrompt } from './AppBanners';
import { useT } from '../i18n';
import { appName } from '../lib/appConfig';
import { Toaster } from './Toaster';

interface NavItem {
  to: string;
  label: string;
  /** Longer label for the sidebar (desktop). */
  longLabel?: string;
  icon: LucideIcon;
  match: (pathname: string) => boolean;
  /** Number on the icon (waiting jobs, for example). */
  badge?: number;
}

const isMine = (p: string) => p === '/' || (p.startsWith('/job/') && !p.startsWith('/job/new'));

function useNavItems(user: SessionUser): NavItem[] {
  const t = useT();
  const isAdmin = user.role === 'admin';
  const { data: mine } = useMyJobs();
  const { data: all } = useAllJobs(isAdmin);
  // Needs attention: ready for pickup or unread messages.
  const readyForPickup = mine?.jobs.filter((j) => j.status === 'done' || j.unread_count > 0).length ?? 0;
  const waiting = all ? all.queues['3d'].waiting + all.queues.paper.waiting : 0;

  const more: NavItem = {
    to: '/more',
    label: t.nav.more,
    icon: Ellipsis,
    match: (p) => p.startsWith('/more'),
  };
  // Leads back to the search and filters last used; for admins the section has its own tabs (SectionNav).
  const inventory: NavItem = {
    to: inventoryListUrl(),
    label: t.nav.inventory,
    icon: Boxes,
    match: isInventoryPath,
  };
  if (!isAdmin) {
    return [
      { to: '/', label: t.nav.myJobs, icon: Inbox, match: isMine, badge: readyForPickup },
      { to: '/job/new', label: t.nav.new, icon: Plus, match: (p) => p.startsWith('/job/new') },
      // People allowed to read the inventory (permission inventory.part / inventory.filament).
      ...(canReadInventory(user) ? [inventory] : []),
      more,
    ];
  }
  // Five entries: that is what still fits the tab bar of a phone.
  return [
    {
      to: '/admin',
      label: t.nav.queueShort,
      longLabel: t.nav.queue,
      icon: Layers,
      match: (p) => p === '/admin' || p.startsWith('/admin/job'),
      badge: waiting,
    },
    {
      to: '/',
      label: t.nav.mine,
      longLabel: t.nav.myJobs,
      icon: Inbox,
      match: isMine,
      badge: readyForPickup,
    },
    inventory,
    { to: '/admin/users', label: t.nav.users, icon: Users, match: (p) => p.startsWith('/admin/users') },
    more,
  ];
}

function CountBadge({ count, className }: { count: number | undefined; className?: string }) {
  if (!count) return null;
  return (
    <span
      className={cn(
        'min-w-5 rounded-full bg-red-600 px-1.5 text-center text-[0.7rem] leading-5 font-bold text-white tabular-nums',
        className,
      )}
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}

function BottomNav({ items, pathname }: { items: NavItem[]; pathname: string }) {
  const t = useT();
  return (
    <nav
      aria-label={t.nav.main}
      className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-stone-200 bg-white/95 backdrop-blur-md lg:hidden print:hidden dark:border-stone-800 dark:bg-stone-900/95"
    >
      <ul
        className="mx-auto grid h-nav max-w-md"
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      >
        {items.map(({ to, label, icon: Icon, match, badge }) => {
          const active = match(pathname);
          return (
            <li key={label}>
              <Link
                to={to}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex h-full flex-col items-center justify-center gap-0.5 text-xs font-medium',
                  active ? 'text-stone-950 dark:text-white' : 'text-stone-500 dark:text-stone-400',
                )}
              >
                <span
                  className={cn(
                    'relative flex h-8 w-14 items-center justify-center rounded-full transition',
                    active && 'bg-accent-400 text-stone-950',
                  )}
                >
                  <Icon className="size-5" aria-hidden />
                  <CountBadge count={badge} className="absolute -top-1 right-1" />
                </span>
                <span className="max-w-full truncate px-1">{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function Sidebar({ items, pathname, user }: { items: NavItem[]; pathname: string; user: SessionUser }) {
  const t = useT();
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-stone-200 bg-white px-4 py-5 lg:flex print:hidden dark:border-stone-800 dark:bg-stone-900">
      <Link to={user.role === 'admin' ? '/admin' : '/'} className="mb-6 flex items-center gap-2.5 px-2">
        <AppLogo className="size-9" />
        <span className="text-lg leading-tight font-bold">{appName()}</span>
      </Link>
      <Link to="/job/new" className="btn btn-primary mb-4 w-full">
        <Plus className="size-5" aria-hidden />
        {t.nav.newJob}
      </Link>
      <nav aria-label={t.nav.main}>
        <ul className="space-y-1">
          {items
            .filter((item) => item.to !== '/job/new')
            .map(({ to, label, longLabel, icon: Icon, match, badge }) => {
              const active = match(pathname);
              return (
                <li key={label}>
                  <Link
                    to={to}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'flex min-h-11 items-center gap-3 rounded-xl px-3 font-medium',
                      active
                        ? 'bg-stone-100 text-stone-950 dark:bg-stone-800 dark:text-white'
                        : 'text-stone-600 hover:bg-stone-50 dark:text-stone-400 dark:hover:bg-stone-800/50',
                    )}
                  >
                    <Icon
                      className={cn('size-5', active && 'text-accent-600 dark:text-accent-400')}
                      aria-hidden
                    />
                    <span className="flex-1">{longLabel ?? label}</span>
                    <CountBadge count={badge} />
                  </Link>
                </li>
              );
            })}
        </ul>
      </nav>
      <Link
        to="/more"
        className="mt-auto flex items-center gap-3 rounded-xl px-3 py-2 hover:bg-stone-50 dark:hover:bg-stone-800/50"
      >
        <span className="flex size-9 items-center justify-center rounded-full bg-stone-200 font-bold dark:bg-stone-800">
          {user.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{user.name}</span>
          <span className="muted flex items-center gap-1 text-xs">
            {user.role === 'admin' && <ShieldCheck className="size-3.5" aria-hidden />}
            {user.role === 'admin' ? t.common.admin : t.common.signedIn}
          </span>
        </span>
      </Link>
    </aside>
  );
}

function SignedInShell({ user }: { user: SessionUser }) {
  const { pathname } = useLocation();
  const items = useNavItems(user);
  // Assign an existing push subscription of this device to the signed-in person (never asks for permission).
  useEffect(() => {
    void syncPush().catch(() => undefined);
  }, [user.id]);
  // Admins get the screens of the inventory in the background, a moment after the start: they then open at once
  // and, once the service worker has seen them, offline too.
  const isAdmin = user.role === 'admin';
  useEffect(() => {
    if (!isAdmin) return;
    const timer = window.setTimeout(() => {
      if (navigator.onLine) preloadInventory();
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [isAdmin]);
  return (
    <div className="min-h-dvh lg:pl-64 print:min-h-0 print:pl-0">
      <Sidebar items={items} pathname={pathname} user={user} />
      <OfflineBanner />
      <main className="pb-[calc(var(--spacing-nav)+env(safe-area-inset-bottom))] lg:pb-0 print:pb-0">
        {canOpen(user, pathname) ? <Outlet /> : <AdminOnlyNotice />}
      </main>
      <BottomNav items={items} pathname={pathname} />
      <div className="print:hidden">
        <Toaster />
      </div>
      <UpdatePrompt />
      <ScrollRestoration />
    </div>
  );
}

export function AppShell() {
  const t = useT();
  const { data: auth, isPending, isError } = useAuthStatus();
  const { pathname, search } = useLocation();

  if (isPending) {
    return (
      <div className="muted flex min-h-dvh items-center justify-center gap-2" role="status">
        <LoaderCircle className="size-5 animate-spin" aria-hidden />
        {t.common.loading}
      </div>
    );
  }
  if (isError || !auth?.user) {
    return <Navigate to={`/login?next=${encodeURIComponent(pathname + search)}`} replace />;
  }
  return <SignedInShell user={auth.user} />;
}
