// Loads app.config.ts and overrides single values from app.config.local.json (own values, not in the repo) and
// from the environment variable APP_CONFIG_JSON (e.g. a GitHub variable in the release workflow) – in this order.
import { existsSync, readFileSync } from 'node:fs';
import defaults from '../app.config.ts';
import { resolveAppConfig, type AppConfig } from './app-config.ts';

export const LOCAL_CONFIG = new URL('../app.config.local.json', import.meta.url);

export function loadAppConfig(): AppConfig {
  return resolveAppConfig(defaults, [
    {
      source: 'app.config.local.json',
      json: existsSync(LOCAL_CONFIG) ? readFileSync(LOCAL_CONFIG, 'utf8') : '',
    },
    { source: 'APP_CONFIG_JSON', json: process.env.APP_CONFIG_JSON ?? '' },
  ]);
}
