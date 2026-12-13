// Einstellungen der Instanz: Standardwerte aus app.config.ts mit Überschreibungen (JSON) zusammenführen und
// prüfen. Ohne Node-APIs, damit die Tests es direkt aufrufen können; geladen wird in scripts/load-app-config.ts.
import { accentPalette, type AccentColor } from './accent.ts';

export interface AppConfig {
  /** Name der App: Seitentitel, Kopfzeile, Anmeldung, Installationsdialog. */
  appName: string;
  /** Kurzer Name unter dem App-Icon auf dem Homescreen. */
  shortName: string;
  /** Überschrift der Inventarliste. */
  inventoryTitle: string;
  /** Akzentfarbe (Tailwind-Palette), siehe app.config.ts. */
  accentColor: AccentColor;
}

/** Namen, die die App anzeigt (landen über vite.config.ts als `__APP_CONFIG__` im Client). */
export type AppNames = Pick<AppConfig, 'appName' | 'shortName' | 'inventoryTitle'>;

const TEXT_KEYS = ['appName', 'shortName', 'inventoryTitle'] as const;

export interface ConfigOverride {
  /** Herkunft für Fehlermeldungen, z. B. „app.config.local.json“. */
  source: string;
  /** JSON-Objekt mit einzelnen Einstellungen; leer = keine Überschreibung. */
  json: string;
}

/** Standardwerte, überschrieben von den JSON-Quellen in ihrer Reihenfolge. Wirft bei Fehlern mit Hinweis. */
export function resolveAppConfig(defaults: AppConfig, overrides: ConfigOverride[]): AppConfig {
  const config: Record<string, unknown> = { ...defaults };
  for (const { source, json } of overrides) {
    if (!json.trim()) continue;
    let data: unknown;
    try {
      data = JSON.parse(json);
    } catch {
      throw new Error(`${source}: kein gültiges JSON`);
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error(`${source}: erwartet ein Objekt wie {"shortName": "…"}`);
    }
    for (const [key, value] of Object.entries(data)) {
      if (!(key in defaults)) {
        throw new Error(
          `${source}: unbekannte Einstellung "${key}". Erlaubt: ${Object.keys(defaults).join(', ')}`,
        );
      }
      config[key] = value;
    }
  }
  for (const key of TEXT_KEYS) {
    const value = config[key];
    if (typeof value !== 'string' || !value.trim()) {
      throw new Error(`app.config: "${key}" muss ein nicht leerer Text sein`);
    }
  }
  accentPalette(String(config.accentColor));
  return config as unknown as AppConfig;
}

/** Für Texte, die in index.html eingesetzt werden. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}
