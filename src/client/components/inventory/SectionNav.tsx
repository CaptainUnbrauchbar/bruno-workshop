// Head and sub-navigation of the inventory section. The section has one entry in the app's main navigation (items,
// locations, scan, categories, labels are its pages), so each of its pages starts with the same head: the title of
// the section, a line for the page (always reserved, so that nothing moves while it loads), the page's action and
// a fixed row of tabs. The head has the same size and place on every page; only the accent line under the tabs
// slides to the page just opened. The queue has a sliding switch of its own, a pill on a track, so that the two
// sections look related but are told apart at a glance.

import { FolderTree, MapPin, Package, ScanLine, Tag, type LucideIcon } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { useT } from '../../i18n';
import { inventoryTitle } from '../../lib/appConfig';
import { cn } from '../../lib/cn';
import { INVENTORY_PATHS, inventoryListUrl } from '../../lib/inventory/routes';
import { useSwipeTabs } from '../../lib/useSwipeTabs';
import { PageHeader } from '../PageHeader';

interface Tab {
  to: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
}

// Every page of the section mounts its own head: the tab of the page shown before, so that the accent line can
// start there and slide over to the new one.
let previousTab: number | null = null;

export function SectionNav({ className }: { className?: string }) {
  const t = useT();
  const { pathname } = useLocation();
  const tabs: Tab[] = [
    {
      to: inventoryListUrl(),
      label: t.inventoryNav.items,
      icon: Package,
      active: pathname === INVENTORY_PATHS.list || pathname.startsWith('/item/'),
    },
    {
      to: INVENTORY_PATHS.locations,
      label: t.inventoryNav.locations,
      icon: MapPin,
      active: pathname.startsWith('/location'),
    },
    {
      to: INVENTORY_PATHS.scan,
      label: t.inventoryNav.scan,
      icon: ScanLine,
      active: pathname.startsWith('/scan'),
    },
    {
      to: INVENTORY_PATHS.categories,
      label: t.inventoryNav.categories,
      icon: FolderTree,
      active: pathname.startsWith('/categories'),
    },
    {
      to: INVENTORY_PATHS.labels,
      label: t.inventoryNav.labels,
      icon: Tag,
      active: pathname.startsWith('/print-labels'),
    },
  ];
  const activeIndex = tabs.findIndex((tab) => tab.active);

  // On a phone a horizontal swipe on the page goes to the neighbouring tab (left = next).
  useSwipeTabs(
    tabs.map((tab) => tab.to),
    activeIndex,
  );

  // Drawn first where the previous page had it, then moved: the transition makes it slide.
  const [shown, setShown] = useState(() => previousTab ?? activeIndex);
  useEffect(() => {
    previousTab = activeIndex;
    const frame = requestAnimationFrame(() => setShown(activeIndex));
    return () => cancelAnimationFrame(frame);
  }, [activeIndex]);

  return (
    <nav aria-label={t.inventoryNav.label} className={cn('px-3 lg:px-6 print:hidden', className)}>
      <ul
        className="relative grid border-b border-line"
        style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
      >
        {tabs.map(({ to, label, icon: Icon, active }) => (
          <li key={to} className="min-w-0">
            <Link
              to={to}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex min-h-14 flex-col items-center justify-center gap-1 px-1 text-xs font-medium transition-colors',
                'lg:min-h-12 lg:flex-row lg:gap-2 lg:text-sm',
                active ? 'text-ink' : 'text-muted hover:text-ink',
              )}
            >
              <Icon className={cn('size-[18px] shrink-0', active && 'text-accent-ink')} aria-hidden />
              <span className="max-w-full truncate">{label}</span>
            </Link>
          </li>
        ))}
        {shown >= 0 && (
          <li
            aria-hidden
            className="pointer-events-none absolute -bottom-px left-0 h-[3px] motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out"
            style={{ width: `${100 / tabs.length}%`, transform: `translateX(${shown * 100}%)` }}
          >
            <span className="absolute inset-x-[18%] inset-y-0 rounded-t-[3px] bg-accent" />
          </li>
        )}
      </ul>
    </nav>
  );
}

/**
 * Head of every page of the inventory section: title of the section, a line for the page, the page's action and
 * the tabs. Sticky on the desktop. Without `nav` (people who may only read the items) just title and line.
 */
export function InventoryHeader({
  subtitle,
  actions,
  nav = true,
  sticky = true,
}: {
  /** The line for the page; reserved while it is missing, so that the tabs keep their place. */
  subtitle?: ReactNode;
  actions?: ReactNode;
  nav?: boolean;
  /** Off when the page makes a larger block sticky that contains the head (the item list with its filters). */
  sticky?: boolean;
}) {
  return (
    <div
      className={cn(
        'print:hidden',
        sticky && 'lg:sticky lg:top-0 lg:z-20 lg:bg-ground/90 lg:backdrop-blur-md',
      )}
    >
      <PageHeader title={inventoryTitle()} subtitle={subtitle || ' '} sticky={false} actions={actions} />
      {nav && <SectionNav className="mb-3" />}
    </div>
  );
}
