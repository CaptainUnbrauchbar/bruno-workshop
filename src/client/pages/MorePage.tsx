import { Braces, Download } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatNumber } from '../../shared/format';
import { useItems, useLocations } from '../api/queries';
import { PageHeader } from '../components/PageHeader';
import { ThemeToggle } from '../components/ThemeToggle';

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

  return (
    <div className="mx-auto max-w-2xl">
      <title>Mehr · Werkstatt-Inventar</title>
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

        <Section title="Daten">
          <div className="card divide-y divide-stone-200 dark:divide-stone-800">
            <a
              href="/api/export"
              download
              className="flex min-h-14 items-center gap-3 px-4 hover:bg-stone-50 dark:hover:bg-stone-800/40"
            >
              <Download className="size-5 text-amber-600 dark:text-amber-400" aria-hidden />
              <span className="flex-1">
                <span className="block font-medium">Backup herunterladen</span>
                <span className="muted block text-xs">Alle Orte und Teile als JSON-Datei</span>
              </span>
            </a>
            <a
              href="/api/openapi.json"
              target="_blank"
              rel="noreferrer"
              className="flex min-h-14 items-center gap-3 px-4 hover:bg-stone-50 dark:hover:bg-stone-800/40"
            >
              <Braces className="size-5 text-amber-600 dark:text-amber-400" aria-hidden />
              <span className="flex-1">
                <span className="block font-medium">API-Beschreibung</span>
                <span className="muted block text-xs">OpenAPI für Skripte und KI-Agenten</span>
              </span>
            </a>
          </div>
        </Section>

        <p className="muted px-1 text-xs">
          Werkstatt-Inventar · Etiketten, QR-Scanner, Login und Offline-Modus folgen in Phase 3.
        </p>
      </div>
    </div>
  );
}
