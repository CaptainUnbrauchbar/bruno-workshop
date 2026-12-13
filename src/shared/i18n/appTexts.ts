// Texte der Instanz je Sprache: Standardnamen (gelten, wenn app.config.ts keine eigenen setzt) und die Texte, die der
// Build ins Manifest und in index.html schreibt. Ohne Abhängigkeiten, damit auch vite.config.ts sie laden kann.

import type { Language } from './core';

export interface AppTexts {
  appName: string;
  shortName: string;
  inventoryTitle: string;
  description: string;
  noscript: string;
  shortcutScan: { name: string; shortName: string; description: string };
  shortcutNewItem: { name: string; shortName: string; description: string };
}

export const APP_TEXTS: Record<Language, AppTexts> = {
  en: {
    appName: 'Workshop Inventory',
    shortName: 'Inventory',
    inventoryTitle: 'Inventory',
    description: 'Small parts, components and 3D printing filaments of the workshop',
    noscript: 'This app needs JavaScript.',
    shortcutScan: { name: 'Scan', shortName: 'Scan', description: 'Scan a QR label' },
    shortcutNewItem: { name: 'New item', shortName: 'New', description: 'Add an item' },
  },
  de: {
    appName: 'Werkstatt-Inventar',
    shortName: 'Inventar',
    inventoryTitle: 'Inventar',
    description: 'Kleinteile, Bauteile und 3D-Druck-Filamente der Werkstatt',
    noscript: 'Diese App braucht JavaScript.',
    shortcutScan: { name: 'Scannen', shortName: 'Scannen', description: 'QR-Etikett scannen' },
    shortcutNewItem: { name: 'Neues Teil', shortName: 'Neu', description: 'Teil anlegen' },
  },
};
