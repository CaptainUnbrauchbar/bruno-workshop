// Einstellungen der Instanz aus app.config.ts (bzw. app.config.local.json / APP_CONFIG_JSON), beim Bauen von
// vite.config.ts eingesetzt (Typ dort: ClientConfig in scripts/app-config.ts). Namen ohne eigenen Wert folgen der
// Sprache: appName() und inventoryTitle() in ../i18n.

import type { Language } from '../../shared/i18n/core';

declare const __APP_CONFIG__: {
  language: Language;
  appName?: string;
  shortName?: string;
  inventoryTitle?: string;
};

export const APP_CONFIG = __APP_CONFIG__;
/** Standardsprache der Instanz: vor dem Login und für das Konto, solange es keine eigene gewählt hat. */
export const DEFAULT_LANGUAGE: Language = __APP_CONFIG__.language;
