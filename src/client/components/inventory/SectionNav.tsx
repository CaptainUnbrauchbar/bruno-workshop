// Sub-navigation of the inventory section. In the former inventory-app these pages were tabs of the main
// navigation (inventory, locations, scan) and entries under "More" (categories, labels). Here the section has
// one entry in the app's main navigation, so its own pages are a row of tabs at the top of each of them.

import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';
import { INVENTORY_PATHS, inventoryListUrl } from '../../lib/inventory/routes';
import { useSwipeTabs } from '../../lib/useSwipeTabs';

export function SectionNav({ className }: { className?: string }) {
  const t = useT();
  const { pathname } = useLocation();
  const listRef = useRef<HTMLUListElement>(null);
  const tabs = [
    {
      to: inventoryListUrl(),
      label: t.inventoryNav.items,
      active: pathname === INVENTORY_PATHS.list || pathname.startsWith('/item/'),
    },
    {
      to: INVENTORY_PATHS.locations,
      label: t.inventoryNav.locations,
      active: pathname.startsWith('/location'),
    },
    { to: INVENTORY_PATHS.scan, label: t.inventoryNav.scan, active: pathname.startsWith('/scan') },
    {
      to: INVENTORY_PATHS.categories,
      label: t.inventoryNav.categories,
      active: pathname.startsWith('/categories'),
    },
    {
      to: INVENTORY_PATHS.labels,
      label: t.inventoryNav.labels,
      active: pathname.startsWith('/print-labels'),
    },
  ];

  // On a phone a horizontal swipe on the page goes to the neighbouring tab (left = next).
  useSwipeTabs(
    tabs.map((tab) => tab.to),
    tabs.findIndex((tab) => tab.active),
  );

  // On a very narrow screen the row scrolls: bring the active tab into view (sideways only).
  useEffect(() => {
    const list = listRef.current;
    const active = list?.querySelector<HTMLElement>('[aria-current="page"]');
    if (list && active) list.scrollLeft = active.offsetLeft - (list.clientWidth - active.offsetWidth) / 2;
  }, [pathname]);

  return (
    <nav aria-label={t.inventoryNav.label} className={cn('print:hidden', className)}>
      <ul
        ref={listRef}
        className="scrollbar-none relative flex overflow-x-auto border-b border-stone-200 px-1 lg:px-4 dark:border-stone-800"
      >
        {tabs.map(({ to, label, active }) => (
          <li key={label} className="flex-1 shrink-0 lg:flex-none">
            <Link
              to={to}
              aria-current={active ? 'page' : undefined}
              className={cn(
                '-mb-px flex min-h-12 items-center justify-center border-b-2 px-2.5 text-sm font-medium whitespace-nowrap',
                active
                  ? 'border-accent-500 text-stone-950 dark:border-accent-400 dark:text-white'
                  : 'border-transparent text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-200',
              )}
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
