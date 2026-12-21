// Frame of the app: the dark tab bar at the bottom (phone), the dark rail on the left (desktop), toasts, scroll restoration,
// update and offline notices. The navigation depends on the role and the permissions; without a sign-in it goes to
// the login. Pages for admins and the Camera tab (lib/access.ts) show a notice to everybody else instead of the
// page. The admins' printer entry carries the status of the bridge and the printer (lib/printer.ts, `navPrinter`):
// a light and the progress in the rail, a dot on the phone's tab while something runs or something is wrong.

import { LoaderCircle, ShieldCheck } from 'lucide-react';
import { useEffect } from 'react';
import { Link, Navigate, Outlet, ScrollRestoration, useLocation } from 'react-router';
import { canReadInventory, canRequestAny } from '../../shared/permissions';
import type { SessionUser } from '../../shared/schemas';
import { usePrinterNav } from '../api/bridgeQueries';
import { useAllJobs, useAuthStatus, useMyJobs } from '../api/queries';
import { CAMERA_PATH, canOpen, isCameraPath } from '../lib/access';
import { hasCameraTab } from '../lib/liveCamera';
import { cn } from '../lib/cn';
import { navPrinter, type NavPrinter } from '../lib/printer';
import { inventoryListUrl, isInventoryPath } from '../lib/inventory/routes';
import { syncPush } from '../lib/push';
import { preloadInventory } from '../pages/inventory/lazy';
import { AdminOnlyNotice } from './AdminOnlyNotice';
import { AppLogo } from './AppLogo';
import { OfflineBanner, UpdatePrompt } from './AppBanners';
import { useLanguage, useT } from '../i18n';
import { appName } from '../lib/appConfig';
import { MachineLight } from './printer/MachineLight';
import { Toaster } from './Toaster';

interface NavItem {
  to: string;
  label: string;
  /** Longer label for the sidebar (desktop). */
  longLabel?: string;
  match: (pathname: string) => boolean;
  /** Number beside the label (waiting jobs, for example). */
  badge?: number;
  /** The printer's entry: status light and progress. */
  printer?: NavPrinter;
  /** Only in the rail of the desktop (the phone's tab bar has room for five). */
  desktopOnly?: boolean;
}

const isMine = (p: string) => p === '/' || (p.startsWith('/job/') && !p.startsWith('/job/new'));

function useNavItems(user: SessionUser): NavItem[] {
  const t = useT();
  const lang = useLanguage();
  const isAdmin = user.role === 'admin';
  const { data: mine } = useMyJobs();
  const { data: all } = useAllJobs(isAdmin);
  // Needs attention: ready for pickup or unread messages.
  const readyForPickup = mine?.jobs.filter((j) => j.status === 'done' || j.unread_count > 0).length ?? 0;
  const waiting = all ? all.queues['3d'].waiting + all.queues.paper.waiting : 0;

  // Friends never ask the bridge: without settings (admins only) the queries stay off.
  const { status: bridge, snapshot, poweredOff } = usePrinterNav();
  const more: NavItem = {
    to: '/more',
    label: t.nav.more,
    match: (p) => p.startsWith('/more'),
  };
  // Leads back to the search and filters last used; for admins the section has its own tabs (SectionNav).
  const inventory: NavItem = {
    to: inventoryListUrl(),
    label: t.nav.inventory,
    match: isInventoryPath,
  };
  if (!isAdmin) {
    const camera = hasCameraTab(user);
    // Five tabs on the phone's bar (“New”, the inventory and the camera beside “My jobs” and “More”): the short
    // label then, as for admins.
    const crowded = camera && canReadInventory(user) && canRequestAny(user);
    return [
      {
        to: '/',
        label: crowded ? t.nav.mine : t.nav.myJobs,
        longLabel: t.nav.myJobs,
        match: isMine,
        badge: readyForPickup,
      },
      // Only for people who may request a print on at least one printer (jobs.3d / jobs.paper).
      ...(canRequestAny(user)
        ? [{ to: '/job/new', label: t.nav.new, match: (p: string) => p.startsWith('/job/new') }]
        : []),
      // People allowed to read the inventory (permission inventory.part / inventory.filament).
      ...(canReadInventory(user) ? [inventory] : []),
      // People allowed to watch the camera at any time (camera.always): five entries at most, as for admins.
      ...(camera ? [{ to: CAMERA_PATH, label: t.nav.camera, match: isCameraPath } satisfies NavItem] : []),
      more,
    ];
  }
  // Five entries on the phone: that is what still fits its tab bar; the users are under “More” there.
  return [
    {
      to: '/admin',
      label: t.nav.queueShort,
      longLabel: t.nav.queue,
      match: (p) => p === '/admin' || p.startsWith('/admin/job'),
      badge: waiting,
    },
    {
      to: '/admin/printer',
      label: t.nav.printer,
      match: (p) => p.startsWith('/admin/printer'),
      printer: navPrinter(bridge, snapshot, t, lang, poweredOff),
    },
    inventory,
    {
      to: '/',
      label: t.nav.mine,
      longLabel: t.nav.myJobs,
      match: isMine,
      badge: readyForPickup,
    },
    {
      to: '/admin/users',
      label: t.nav.users,
      match: (p) => p.startsWith('/admin/users'),
      desktopOnly: true,
    },
    more,
  ];
}

function CountBadge({ count, className }: { count: number | undefined; className?: string }) {
  if (!count) return null;
  return (
    <span
      className={cn(
        'figure min-w-5 rounded-control bg-accent px-1.5 text-center text-[11px] leading-5 font-bold text-white',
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
      className="pb-safe fixed inset-x-0 bottom-0 z-30 bg-rail lg:hidden print:hidden"
    >
      <ul
        className="mx-auto grid h-nav max-w-md"
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      >
        {items.map(({ to, label, match, badge, printer }) => {
          const dot = printer?.notable ? printer : undefined;
          const active = match(pathname);
          // “New” (friends) is the one accent box of the bar.
          const isNew = to === '/job/new';
          return (
            <li key={label}>
              <Link
                to={to}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex h-full flex-col items-center justify-center gap-1 text-xs',
                  active || isNew ? 'text-rail-ink' : 'text-rail-muted hover:text-rail-ink',
                  active && 'font-semibold',
                  active &&
                    !isNew &&
                    "before:absolute before:inset-x-[22%] before:top-0 before:h-[3px] before:bg-rail-mark before:content-['']",
                )}
              >
                {isNew && (
                  <span
                    aria-hidden
                    className="flex h-7 w-[52px] items-center justify-center rounded-control bg-accent text-lg leading-none font-bold text-white"
                  >
                    +
                  </span>
                )}
                <span className="relative max-w-full px-1">
                  <span className="block truncate">{label}</span>
                  <CountBadge count={badge} className="absolute -top-5 -right-4" />
                  {dot && <MachineLight light={dot.light} rail className="absolute -top-1 -right-1.5" />}
                </span>
                {printer && <span className="sr-only">{printer.label}</span>}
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
    // The rail is a column of the page as tall as the page (owner, 2026-12-19: the panel reaches the bottom on every
    // page); its content stays in view while the page scrolls, with the user at the foot of the window and a scroll of
    // its own when the window is too low for it.
    <div className="hidden w-64 shrink-0 bg-rail lg:block print:hidden">
      <aside className="sticky top-0 flex h-dvh flex-col gap-6 overflow-y-auto px-4 py-6 text-rail-ink">
        <Link to={user.role === 'admin' ? '/admin' : '/'} className="flex items-center gap-2.5 px-1.5">
          <AppLogo className="size-[30px]" />
          <span className="font-display text-[15px] leading-tight font-semibold">{appName()}</span>
        </Link>
        {canRequestAny(user) && (
          <Link to="/job/new" className="btn btn-primary w-full">
            {t.nav.newJob}
          </Link>
        )}
        <nav aria-label={t.nav.main}>
          <ul className="flex flex-col gap-0.5">
            {items
              .filter((item) => item.to !== '/job/new')
              .map(({ to, label, longLabel, match, badge, printer }) => {
                const active = match(pathname);
                return (
                  <li key={label}>
                    <Link
                      to={to}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        // The current entry is bold on rail-2, with a bar of the rail's mark at its left edge.
                        "relative flex min-h-10 items-center gap-2 overflow-hidden rounded-control px-4 text-[15px] before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:content-['']",
                        active
                          ? 'bg-rail-2 font-semibold text-rail-ink before:bg-rail-mark'
                          : 'text-rail-muted hover:bg-rail-2 hover:text-rail-ink',
                      )}
                    >
                      <span className="flex-1">{longLabel ?? label}</span>
                      <CountBadge count={badge} />
                      {printer && (
                        <span title={printer.label} className="flex items-center">
                          <MachineLight light={printer.light} rail className="text-xs">
                            {printer.progress}
                          </MachineLight>
                          <span className="sr-only">{printer.label}</span>
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
          </ul>
        </nav>
        <Link
          to="/more"
          className="mt-auto flex min-h-13 items-center gap-3 rounded-control border-t border-rail-2 px-2 pt-3 hover:bg-rail-2"
        >
          <span className="flex size-9 items-center justify-center rounded-full bg-rail-2 font-semibold">
            {user.name.slice(0, 1).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">{user.name}</span>
            <span className="flex items-center gap-1 text-[13px] text-rail-muted">
              {user.role === 'admin' && <ShieldCheck className="size-3.5" aria-hidden />}
              {user.role === 'admin' ? t.common.admin : t.common.signedIn}
            </span>
          </span>
        </Link>
      </aside>
    </div>
  );
}

function SignedInShell({ user }: { user: SessionUser }) {
  const { pathname } = useLocation();
  const items = useNavItems(user);
  // Assign an existing push subscription of this device to the signed-in person (never asks for permission).
  useEffect(() => {
    void syncPush(user.id).catch(() => undefined);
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
    <div className="min-h-dvh lg:flex print:block print:min-h-0">
      <Sidebar items={items} pathname={pathname} user={user} />
      <div className="min-w-0 flex-1">
        <OfflineBanner />
        <main className="pb-[calc(var(--spacing-nav)+env(safe-area-inset-bottom))] lg:pb-0 print:pb-0">
          {canOpen(user, pathname) ? <Outlet /> : <AdminOnlyNotice camera={isCameraPath(pathname)} />}
        </main>
      </div>
      <BottomNav items={items.filter((item) => !item.desktopOnly)} pathname={pathname} />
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
