// Names of the app per language, and the settings of the instance that vite.config.ts inserts as `__APP_CONFIG__`.
// Names set in app.config.ts apply as they are; names left out follow the language.

import type { Language } from './core';

export interface AppNames {
  /** Name of the app: page title, header, sign-in, install dialog. */
  appName: string;
  /** Short name below the app icon. */
  shortName: string;
  /** Heading of the queue (admin). */
  queueTitle: string;
  /** Heading of the inventory list (admin section). */
  inventoryTitle: string;
}

// The app's name is the project's brand, lowercase on purpose and the same in both languages; the headings of the
// sections are translated.
export const DEFAULT_APP_NAMES: Record<Language, AppNames> = {
  en: { appName: 'bruno workshop', shortName: 'bruno', queueTitle: 'Queue', inventoryTitle: 'Inventory' },
  de: {
    appName: 'bruno workshop',
    shortName: 'bruno',
    queueTitle: 'Warteschlange',
    inventoryTitle: 'Inventar',
  },
};

/** What the build passes on from app.config.ts to client and Worker. `null` = the name follows the language. */
export interface InstanceConfig {
  language: Language;
  appName: string | null;
  shortName: string | null;
  queueTitle: string | null;
  inventoryTitle: string | null;
  /** Name of the admin in texts that mention them; `null` = “the admin”. Not an app name, same in every language. */
  adminName: string | null;
  /** Texts of the sign-in page, the same in every language; `null` = the name of the app / the tagline / none. */
  loginTitle: string | null;
  loginTagline: string | null;
  loginFooter: string | null;
}

/** Fixed names of the instance, otherwise the default names of the language. */
export function appNamesFor(config: InstanceConfig, lang: Language): AppNames {
  const defaults = DEFAULT_APP_NAMES[lang];
  return {
    appName: config.appName ?? defaults.appName,
    shortName: config.shortName ?? defaults.shortName,
    queueTitle: config.queueTitle ?? defaults.queueTitle,
    inventoryTitle: config.inventoryTitle ?? defaults.inventoryTitle,
  };
}

/**
 * Texts for the manifest and index.html (build time). The manifest and `<noscript>` take the default language of
 * the instance; the start watchdog (src/client/startWatchdog.ts) gets every language and picks the one last chosen
 * on the device – it shows when the catalogs could not load.
 */
export const INSTALL_TEXTS: Record<
  Language,
  {
    description: string;
    newJob: string;
    newJobShort: string;
    newJobDescription: string;
    noscript: string;
    startFailedTitle: string;
    startFailedText: string;
    startFailedReload: string;
  }
> = {
  en: {
    description: 'Submit and track print jobs for 3D and paper printers',
    newJob: 'New job',
    newJobShort: 'New',
    newJobDescription: 'Submit a print job',
    noscript: 'This app needs JavaScript.',
    startFailedTitle: 'The app could not start',
    startFailedText: 'Check the connection and reload. If it happens again, wait a few minutes.',
    startFailedReload: 'Reload',
  },
  de: {
    description: 'Druckaufträge für 3D- und Papierdrucker einreichen und verfolgen',
    newJob: 'Neuer Auftrag',
    newJobShort: 'Neu',
    newJobDescription: 'Druckauftrag einreichen',
    noscript: 'Diese App braucht JavaScript.',
    startFailedTitle: 'Die App konnte nicht starten',
    startFailedText: 'Prüf die Verbindung und lade neu. Passiert es wieder, warte ein paar Minuten.',
    startFailedReload: 'Neu laden',
  },
};
