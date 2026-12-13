// Rahmen der App: Tab-Leiste unten (Handy), Seitenleiste links (Desktop), Toasts, Scroll-Wiederherstellung,
// Update- und Offline-Hinweis. Beim Drucken (Etiketten) bleibt nur der Seiteninhalt.

import { Boxes, Ellipsis, MapPin, Plus, ScanQrCode, Wrench, type LucideIcon } from 'lucide-react';
import { Link, Outlet, ScrollRestoration, useLocation } from 'react-router';
import { cn } from '../lib/cn';
import { OfflineBanner, UpdatePrompt } from './AppBanners';
import { Toaster } from './Toaster';
import { APP_NAME } from '../lib/appConfig';

// Zuletzt genutzte Such-/Filterparameter der Inventarliste, damit der Tab dorthin zurückführt.
let lastInventorySearch = '';
export function rememberInventorySearch(search: string) {
  lastInventorySearch = search;
}

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  match: (pathname: string) => boolean;
}

function navItems(): NavItem[] {
  return [
    {
      to: `/${lastInventorySearch}`,
      label: 'Inventar',
      icon: Boxes,
      match: (p) => p === '/' || (p.startsWith('/item/') && !p.startsWith('/item/new')),
    },
    { to: '/locations', label: 'Orte', icon: MapPin, match: (p) => p.startsWith('/location') },
    { to: '/scan', label: 'Scannen', icon: ScanQrCode, match: (p) => p.startsWith('/scan') },
    {
      to: '/more',
      label: 'Mehr',
      icon: Ellipsis,
      match: (p) => p.startsWith('/more') || p.startsWith('/print-labels') || p.startsWith('/categories'),
    },
  ];
}

function BottomNav({ pathname }: { pathname: string }) {
  return (
    <nav
      aria-label="Hauptnavigation"
      className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-stone-200 bg-white/95 backdrop-blur-md lg:hidden print:hidden dark:border-stone-800 dark:bg-stone-900/95"
    >
      <ul className="mx-auto grid h-nav max-w-md grid-cols-4">
        {navItems().map(({ to, label, icon: Icon, match }) => {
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
                    'flex h-8 w-14 items-center justify-center rounded-full transition',
                    active && 'bg-accent-400 text-stone-950',
                  )}
                >
                  <Icon className="size-5" aria-hidden />
                </span>
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function Sidebar({ pathname }: { pathname: string }) {
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-stone-200 bg-white px-4 py-5 lg:flex print:hidden dark:border-stone-800 dark:bg-stone-900">
      <Link to="/" className="mb-6 flex items-center gap-2.5 px-2">
        <span className="flex size-9 items-center justify-center rounded-xl bg-accent-400 text-stone-950">
          <Wrench className="size-5" aria-hidden />
        </span>
        <span className="text-lg leading-tight font-bold">{APP_NAME}</span>
      </Link>
      <Link to="/item/new" className="btn btn-primary mb-4 w-full">
        <Plus className="size-5" aria-hidden />
        Neues Teil
      </Link>
      <nav aria-label="Hauptnavigation">
        <ul className="space-y-1">
          {navItems().map(({ to, label, icon: Icon, match }) => {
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
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </aside>
  );
}

export function AppShell() {
  const { pathname } = useLocation();
  return (
    <div className="min-h-dvh lg:pl-64 print:min-h-0 print:pl-0">
      <Sidebar pathname={pathname} />
      <OfflineBanner />
      <main className="pb-[calc(var(--spacing-nav)+env(safe-area-inset-bottom))] lg:pb-0 print:pb-0">
        <Outlet />
      </main>
      <BottomNav pathname={pathname} />
      <div className="print:hidden">
        <Toaster />
      </div>
      <UpdatePrompt />
      <ScrollRestoration />
    </div>
  );
}
