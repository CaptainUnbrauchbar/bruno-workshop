// Lädt app.config.ts und überschreibt einzelne Werte aus app.config.local.json (eigene Werte, nicht im Repo) und
// der Umgebungsvariablen APP_CONFIG_JSON (z. B. GitHub-Variable im Release-Workflow) – in dieser Reihenfolge.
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
