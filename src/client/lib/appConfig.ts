// Namen aus app.config.ts (bzw. app.config.local.json / APP_CONFIG_JSON), beim Bauen von vite.config.ts eingesetzt
// (Typ dort: AppNames in scripts/app-config.ts).
declare const __APP_CONFIG__: { appName: string; shortName: string; inventoryTitle: string };

/** Name der App, z. B. für Seitentitel: `Mehr · ${APP_NAME}`. */
export const APP_NAME = __APP_CONFIG__.appName;
/** Überschrift der Inventarliste. */
export const INVENTORY_TITLE = __APP_CONFIG__.inventoryTitle;
