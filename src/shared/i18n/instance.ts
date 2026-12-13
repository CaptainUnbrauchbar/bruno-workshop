// Einstellungen der Instanz aus app.config.ts (beim Bauen von vite.config.ts eingesetzt, in Tests von
// vitest.config.ts). Gilt im Client, im Worker und in Tests.

import type { InstanceConfig } from './appNames';

declare const __APP_CONFIG__: InstanceConfig;

export const INSTANCE: InstanceConfig = __APP_CONFIG__;

/** Standardsprache: vor der Anmeldung, für Konten ohne eigene Wahl, für Anfragen ohne `Accept-Language`. */
export const DEFAULT_LANGUAGE = INSTANCE.language;
