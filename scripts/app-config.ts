// Settings of the instance: merges the defaults from app.config.ts with overrides (JSON) and checks them. Without
// Node APIs, so that the tests can call it directly; the loading happens in scripts/load-app-config.ts.
import type { InstanceConfig } from '../src/shared/i18n/appNames.ts';
import { LANGUAGES, isLanguage, type Language } from '../src/shared/i18n/core.ts';
import { accentPalette, type AccentColor } from './accent.ts';

export interface AppConfig {
  /** Default language: before sign-in, for accounts without a choice of their own, for scripts and agents. */
  language: Language;
  /** Fixed name of the app; left out, it follows the language (“Print Queue” / “Druckwarteschlange”). */
  appName?: string;
  /** Fixed short name below the app icon; left out, it follows the language. */
  shortName?: string;
  /** Fixed heading of the queue (admin); left out, it follows the language. */
  queueTitle?: string;
  /** Fixed heading of the inventory list (admin section); left out, it follows the language. */
  inventoryTitle?: string;
  /** Accent colour (Tailwind palette), see app.config.ts. */
  accentColor: AccentColor;
}

const TEXT_KEYS = ['appName', 'shortName', 'queueTitle', 'inventoryTitle'] as const;
/** All settings, including the optional ones that app.config.ts only shows as an example. */
const KEYS = ['language', ...TEXT_KEYS, 'accentColor'] as const;

export interface ConfigOverride {
  /** Origin for error messages, e.g. “app.config.local.json”. */
  source: string;
  /** JSON object with single settings; empty = no override. */
  json: string;
}

/** The defaults, overridden by the JSON sources in their order. Throws with a hint on errors. */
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

/** What client and Worker get as `__APP_CONFIG__`. */
export function instanceConfig(config: AppConfig): InstanceConfig {
  return {
    language: config.language,
    appName: config.appName ?? null,
    shortName: config.shortName ?? null,
    queueTitle: config.queueTitle ?? null,
    inventoryTitle: config.inventoryTitle ?? null,
  };
}

/** For texts that are inserted into index.html. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}
