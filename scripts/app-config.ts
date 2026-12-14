// Einstellungen der Instanz: Standardwerte aus app.config.ts mit Überschreibungen (JSON) zusammenführen und
// prüfen. Ohne Node-APIs, damit die Tests es direkt aufrufen können; geladen wird in scripts/load-app-config.ts.
import type { InstanceConfig } from '../src/shared/i18n/appNames.ts';
import { LANGUAGES, isLanguage, type Language } from '../src/shared/i18n/core.ts';
import { accentPalette, type AccentColor } from './accent.ts';

export interface AppConfig {
  /** Standardsprache: vor der Anmeldung, für Konten ohne eigene Wahl, für Skripte und Agenten. */
  language: Language;
  /** Fester Name der App; weggelassen folgt er der Sprache („Print Queue“ / „Druckwarteschlange“). */
  appName?: string;
  /** Fester kurzer Name unter dem App-Icon; weggelassen folgt er der Sprache. */
  shortName?: string;
  /** Feste Überschrift der Warteschlange (Admin); weggelassen folgt sie der Sprache. */
  queueTitle?: string;
  /** Fixed heading of the inventory list (admin section); left out, it follows the language. */
  inventoryTitle?: string;
  /** Akzentfarbe (Tailwind-Palette), siehe app.config.ts. */
  accentColor: AccentColor;
}

const TEXT_KEYS = ['appName', 'shortName', 'queueTitle', 'inventoryTitle'] as const;
/** Alle Einstellungen, auch die optionalen, die in app.config.ts nur als Beispiel stehen. */
const KEYS = ['language', ...TEXT_KEYS, 'accentColor'] as const;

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
      if (!(KEYS as readonly string[]).includes(key)) {
        throw new Error(`${source}: unbekannte Einstellung "${key}". Erlaubt: ${KEYS.join(', ')}`);
      }
      config[key] = value;
    }
  }
  if (!isLanguage(config.language)) {
    throw new Error(`app.config: "language" muss eine dieser Sprachen sein: ${LANGUAGES.join(', ')}`);
  }
  for (const key of TEXT_KEYS) {
    const value = config[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || !value.trim()) {
      throw new Error(`app.config: "${key}" muss ein nicht leerer Text sein (oder weglassen)`);
    }
  }
  accentPalette(String(config.accentColor));
  return config as unknown as AppConfig;
}

/** Was Client und Worker als `__APP_CONFIG__` bekommen. */
export function instanceConfig(config: AppConfig): InstanceConfig {
  return {
    language: config.language,
    appName: config.appName ?? null,
    shortName: config.shortName ?? null,
    queueTitle: config.queueTitle ?? null,
    inventoryTitle: config.inventoryTitle ?? null,
  };
}

/** Für Texte, die in index.html eingesetzt werden. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}
