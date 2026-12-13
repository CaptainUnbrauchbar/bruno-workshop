// Einstellungen des Kontos (Tabelle `account_settings`, höchstens eine Zeile). Derzeit nur die Sprache;
// `null` heißt: Standard der Instanz aus app.config.ts. Kein Hono-Import.

import { isLanguage, type Language } from '../../shared/i18n/core';
import { nowIso } from './common';

export async function getAccountLanguage(db: D1Database): Promise<Language | null> {
  const row = await db
    .prepare('SELECT language FROM account_settings WHERE id = 1')
    .first<{ language: string | null }>();
  return isLanguage(row?.language) ? row.language : null;
}

export async function setAccountLanguage(db: D1Database, language: Language | null): Promise<void> {
  await db
    .prepare(
      `INSERT INTO account_settings (id, language, updated_at) VALUES (1, ?, ?)
       ON CONFLICT (id) DO UPDATE SET language = excluded.language, updated_at = excluded.updated_at`,
    )
    .bind(language, nowIso())
    .run();
}
