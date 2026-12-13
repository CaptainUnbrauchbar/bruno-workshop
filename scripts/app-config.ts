// Einstellungen der Instanz: Standardwerte aus app.config.ts mit Überschreibungen (JSON) zusammenführen und
// prüfen. Ohne Node-APIs, damit die Tests es direkt aufrufen können; geladen wird in scripts/load-app-config.ts.
import { APP_TEXTS } from '../src/shared/i18n/appTexts.ts';
import { LANGUAGES, isLanguage, type Language } from '../src/shared/i18n/core.ts';
import { accentPalette, type AccentColor } from './accent.ts';

export interface AppConfig {
  /** Standardsprache: vor der Anmeldung, für Konten ohne eigene Wahl und für Skripte/Agenten. */
  language: Language;
  /** Name der App: Seitentitel, Kopfzeile, Anmeldung, Installationsdialog. Fehlt er, gilt der Name der Sprache. */
  appName?: string;
  /** Kurzer Name unter dem App-Icon auf dem Homescreen. Fehlt er, gilt der Name der Sprache. */
  shortName?: string;
  /** Überschrift der Inventarliste. Fehlt sie, gilt die der Sprache. */
  inventoryTitle?: string;
  /** Akzentfarbe (Tailwind-Palette), siehe app.config.ts. */
  accentColor: AccentColor;
}

/** Was der Client braucht (landet über vite.config.ts als `__APP_CONFIG__` im Client und im Worker). */
export type ClientConfig = Pick<AppConfig, 'language' | 'appName' | 'shortName' | 'inventoryTitle'>;

const KEYS = ['language', 'appName', 'shortName', 'inventoryTitle', 'accentColor'] as const;
const NAME_KEYS = ['appName', 'shortName', 'inventoryTitle'] as const;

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
      throw new Error(`${source}: erwartet ein Objekt wie {"language": "de"}`);
    }
    for (const [key, value] of Object.entries(data)) {
      if (!(KEYS as readonly string[]).includes(key)) {
        throw new Error(`${source}: unbekannte Einstellung "${key}". Erlaubt: ${KEYS.join(', ')}`);
      }
      config[key] = value;
    }
  }
  if (!isLanguage(config.language)) {
    throw new Error(`app.config: "language" muss eine dieser Sprachen sein: ${LANGUAGES.join(', ')}`);
  }
  for (const key of NAME_KEYS) {
    const value = config[key];
    if (value !== undefined && (typeof value !== 'string' || !value.trim())) {
      throw new Error(`app.config: "${key}" muss ein nicht leerer Text sein oder fehlen`);
    }
  }
  accentPalette(String(config.accentColor));
  return config as unknown as AppConfig;
}

/** Namen für Manifest und index.html: eigene aus der Config, sonst die der Standardsprache. */
export function resolveNames(config: AppConfig): Required<Pick<AppConfig, (typeof NAME_KEYS)[number]>> {
  const texts = APP_TEXTS[config.language];
  return {
    appName: config.appName ?? texts.appName,
    shortName: config.shortName ?? texts.shortName,
    inventoryTitle: config.inventoryTitle ?? texts.inventoryTitle,
  };
}

/** Für Texte, die in index.html eingesetzt werden. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}
