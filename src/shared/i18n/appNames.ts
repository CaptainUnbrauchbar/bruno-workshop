// Namen der App je Sprache und die Einstellungen der Instanz, die vite.config.ts als `__APP_CONFIG__` einsetzt.
// Gesetzte Namen in app.config.ts gelten fest; weggelassene folgen der Sprache (docs/PLAN.md, Phase 4).

import type { Language } from './core';

export interface AppNames {
  /** Name der App: Seitentitel, Kopfzeile, Anmeldung, Installationsdialog. */
  appName: string;
  /** Kurzer Name unter dem App-Icon. */
  shortName: string;
  /** Überschrift der Warteschlange (Admin). */
  queueTitle: string;
  /** Heading of the inventory list (admin section). */
  inventoryTitle: string;
}

export const DEFAULT_APP_NAMES: Record<Language, AppNames> = {
  en: { appName: 'Print Queue', shortName: 'Print', queueTitle: 'Queue', inventoryTitle: 'Inventory' },
  de: {
    appName: 'Druckwarteschlange',
    shortName: 'Drucken',
    queueTitle: 'Warteschlange',
    inventoryTitle: 'Inventar',
  },
};

/** Was der Build aus app.config.ts an Client und Worker weitergibt. `null` = Name folgt der Sprache. */
export interface InstanceConfig {
  language: Language;
  appName: string | null;
  shortName: string | null;
  queueTitle: string | null;
  inventoryTitle: string | null;
}

/** Feste Namen der Instanz, sonst die Standardnamen der Sprache. */
export function appNamesFor(config: InstanceConfig, lang: Language): AppNames {
  const defaults = DEFAULT_APP_NAMES[lang];
  return {
    appName: config.appName ?? defaults.appName,
    shortName: config.shortName ?? defaults.shortName,
    queueTitle: config.queueTitle ?? defaults.queueTitle,
    inventoryTitle: config.inventoryTitle ?? defaults.inventoryTitle,
  };
}

/** Texte für Manifest und index.html (Build-Zeit, Standardsprache der Instanz). */
export const INSTALL_TEXTS: Record<
  Language,
  { description: string; newJob: string; newJobShort: string; newJobDescription: string; noscript: string }
> = {
  en: {
    description: 'Submit and track print jobs for 3D and paper printers',
    newJob: 'New job',
    newJobShort: 'New',
    newJobDescription: 'Submit a print job',
    noscript: 'This app needs JavaScript.',
  },
  de: {
    description: 'Druckaufträge für 3D- und Papierdrucker einreichen und verfolgen',
    newJob: 'Neuer Auftrag',
    newJobShort: 'Neu',
    newJobDescription: 'Druckauftrag einreichen',
    noscript: 'Diese App braucht JavaScript.',
  },
};
