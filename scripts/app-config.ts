// Settings of the instance: merges the defaults from app.config.ts with overrides (JSON) and checks them. Without
// Node APIs, so that the tests can call it directly; the loading happens in scripts/load-app-config.ts.
import type { InstanceConfig } from '../src/shared/i18n/appNames.ts';
import { LANGUAGES, isLanguage, type Language } from '../src/shared/i18n/core.ts';
import { accentPalette, type AccentColor } from './accent.ts';

export interface AppConfig {
  /** Default language: before sign-in, for accounts without a choice of their own, for scripts and agents. */
  language: Language;
  /** Fixed name of the app; left out, the default name (“bruno workshop”, in every language). */
  appName?: string;
  /** Fixed short name below the app icon; left out, the default short name (“bruno”, in every language). */
  shortName?: string;
  /** Fixed heading of the queue (admin); left out, it follows the language. */
  queueTitle?: string;
  /** Fixed heading of the inventory list (admin section); left out, it follows the language. */
  inventoryTitle?: string;
  /** Name of the admin in some texts (e.g. the job form); left out, the texts say “the admin”. */
  adminName?: string;
  /** Heading of the sign-in page; left out, the name of the app. */
  loginTitle?: string;
  /** Line under it on the sign-in page; left out, the tagline of the language. */
  loginTagline?: string;
  /** Small extra line on the sign-in page (below the tagline); left out, none. */
  loginFooter?: string;
  /** Accent colour (Tailwind palette), see app.config.ts. */
  accentColor: AccentColor;
}

const TEXT_KEYS = ['appName', 'shortName', 'queueTitle', 'inventoryTitle', 'adminName'] as const;
/** Upper limit for the length of a name, so that a typo cannot fill the screen. */
export const MAX_NAME_LENGTH = 60;
/** Texts of the sign-in page: sentences rather than names, so a little longer. */
const LOGIN_KEYS = ['loginTitle', 'loginTagline', 'loginFooter'] as const;
export const MAX_LOGIN_TEXT_LENGTH = 160;
/** All settings, including the optional ones that app.config.ts only shows as an example. */
const KEYS = ['language', ...TEXT_KEYS, ...LOGIN_KEYS, 'accentColor'] as const;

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
      throw new Error(`${source}: not valid JSON`);
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error(`${source}: expected an object like {"shortName": "…"}`);
    }
    for (const [key, value] of Object.entries(data)) {
      if (!(KEYS as readonly string[]).includes(key)) {
        throw new Error(`${source}: unknown setting "${key}". Allowed: ${KEYS.join(', ')}`);
      }
      config[key] = value;
    }
  }
  if (!isLanguage(config.language)) {
    throw new Error(`app.config: "language" must be one of these languages: ${LANGUAGES.join(', ')}`);
  }
  const limits: [readonly string[], number][] = [
    [TEXT_KEYS, MAX_NAME_LENGTH],
    [LOGIN_KEYS, MAX_LOGIN_TEXT_LENGTH],
  ];
  for (const [keys, limit] of limits) {
    for (const key of keys) {
      const value = config[key];
      if (value === undefined) continue;
      if (typeof value !== 'string' || !value.trim()) {
        throw new Error(`app.config: "${key}" must be a non-empty text (or left out)`);
      }
      if (value.trim().length > limit) {
        throw new Error(`app.config: "${key}" must be at most ${limit} characters`);
      }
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
    adminName: config.adminName?.trim() ?? null,
    loginTitle: config.loginTitle?.trim() ?? null,
    loginTagline: config.loginTagline?.trim() ?? null,
    loginFooter: config.loginFooter?.trim() ?? null,
  };
}

/** For texts that are inserted into index.html. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}
