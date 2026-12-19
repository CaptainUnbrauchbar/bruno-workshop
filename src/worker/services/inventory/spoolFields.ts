// Spool fields of filament items (AP-32): normalising, uniqueness and the lookup by tag. Rules and the default
// filament IDs: src/shared/inventory/spoolFields.ts. No Hono import.

import type { Attributes, Item, ItemType, SpoolFieldsCondition } from '../../../shared/inventory/schemas';
import {
  NFC_UID_KEY,
  UNIQUE_SPOOL_KEYS,
  normalizeNfcUid,
  normalizeSpoolFields,
  normalizeSpoolFieldValue,
  normalizeTrayUuid,
  type SpoolFieldIssue,
  type UniqueSpoolKey,
} from '../../../shared/inventory/spoolFields';
import type { Msg } from '../../../shared/i18n/api';
import { conflict, notFound, preconditionFailed, validationError, type ErrorDetail } from '../../lib/errors';
import { ITEM_COLUMNS, LOCATION_TREE_CTE, mapItem, type ItemRow } from './common';

// The expressions are those of the unique indexes in migration 0008, so that SQLite uses them.
const KEY_EXPRESSION: Record<UniqueSpoolKey, string> = {
  nfc_uid: "json_extract(i.attributes, '$.nfc_uid')",
  bambu_tray_uuid: "json_extract(i.attributes, '$.bambu_tray_uuid')",
};

export const spoolIssueMessage =
  (issue: SpoolFieldIssue): Msg =>
  (m) =>
    issue.code === 'filament_only'
      ? m.inventory.spoolFieldFilamentOnly(issue.key)
      : m.inventory.spoolFieldInvalid(issue.key);

/** Spool fields in their stored form; an invalid one is a validation error with the field in `details`. */
export function checkSpoolFields(itemType: ItemType, attributes: Attributes): Attributes {
  const result = normalizeSpoolFields(itemType, attributes);
  const [first] = result.issues;
  if (first) {
    throw validationError(
      (m) => `${spoolIssueMessage(first)(m)}.`,
      result.issues.map((issue) => ({ path: `attributes.${issue.key}`, message: spoolIssueMessage(issue) })),
    );
  }
  return result.attributes;
}

async function holderOf(
  db: D1Database,
  key: UniqueSpoolKey,
  value: string,
  exceptId: number | null,
): Promise<{ id: number; name: string } | null> {
  return db
    .prepare(`SELECT i.id, i.name FROM items i WHERE ${KEY_EXPRESSION[key]} = ? AND i.id IS NOT ? LIMIT 1`)
    .bind(value, exceptId)
    .first<{ id: number; name: string }>();
}

/** 409 when another item already holds the NFC UID or the Bambu spool ID of `attributes` (stored form). */
export async function assertSpoolIdsFree(
  db: D1Database,
  attributes: Attributes,
  ownId: number | null = null,
): Promise<void> {
  for (const key of UNIQUE_SPOOL_KEYS) {
    const value = attributes[key];
    if (typeof value !== 'string') continue;
    const holder = await holderOf(db, key, value, ownId);
    if (holder) throw spoolIdTaken(key, value, holder);
  }
}

function spoolIdTaken(key: UniqueSpoolKey, value: string, holder: { id: number; name: string }) {
  const details: ErrorDetail[] = [
    { path: `attributes.${key}`, message: (m) => m.inventory.spoolIdTakenShort(holder.name, holder.id) },
  ];
  return conflict((m) => m.inventory.spoolIdTaken(key, value, holder.name, holder.id), details);
}

/**
 * A write failed: if a unique index of the spool fields refused it (another write took the value in the meantime),
 * the same 409 as the check before; otherwise the error itself.
 */
export async function spoolConflictOr(
  db: D1Database,
  err: unknown,
  attributes: Attributes,
  ownId: number | null,
): Promise<unknown> {
  if (!(err instanceof Error && /UNIQUE/i.test(err.message))) return err;
  for (const key of UNIQUE_SPOOL_KEYS) {
    const value = attributes[key];
    if (typeof value !== 'string') continue;
    const holder = await holderOf(db, key, value, ownId);
    if (holder) return spoolIdTaken(key, value, holder);
  }
  return err;
}

/**
 * The value of `attributes = …` in an UPDATE of `items`: the JSON bound first (`?`), with the spool fields `kept`
 * taken from the row as it is at the moment of the write (one the row lacks is left out). `params` follow the JSON.
 */
export function keptSpoolFieldsSql(kept: readonly string[]): { sql: string; params: string[] } {
  if (kept.length === 0) return { sql: '?', params: [] };
  const pairs = kept.map(() => '?, json_extract(attributes, ?)').join(', ');
  // json_patch removes a key whose new value is null (RFC 7396): a field the row lacks stays absent.
  return { sql: `json_patch(?, json_object(${pairs}))`, params: kept.flatMap((key) => [key, `$.${key}`]) };
}

/** One field of a precondition in its stored form: `null` = the item must have none. */
export type SpoolCondition = readonly (readonly [key: string, expected: string | null])[];

/**
 * The precondition of a spool-fields write (`if_current`) in stored form. A value that is no valid value of its
 * field is kept as sent: it cannot equal anything stored, so the write is refused as stale rather than as invalid.
 */
export function spoolCondition(condition: SpoolFieldsCondition | undefined): SpoolCondition {
  if (!condition) return [];
  return Object.entries(condition)
    .filter((entry): entry is [string, string | null] => entry[1] !== undefined)
    .map(([key, value]) => [key, normalizeSpoolFieldValue(key, value) ?? (value?.trim() ? value : null)]);
}

/** The `AND …` part of the UPDATE that makes a write conditional: `IS` also matches an empty field (NULL). */
export function conditionSql(condition: SpoolCondition): { sql: string; params: (string | null)[] } {
  return {
    sql: condition.map(() => ' AND json_extract(attributes, ?) IS ?').join(''),
    params: condition.flatMap(([key, expected]) => [`$.${key}`, expected]),
  };
}

/** 409 `precondition_failed` when a field of the condition has another value in `stored` than expected. */
export function assertCondition(stored: Attributes, condition: SpoolCondition): void {
  const current: Record<string, string | null> = {};
  for (const [key, expected] of condition) {
    const value = stored[key];
    const actual = typeof value === 'string' ? value : null;
    if (actual !== expected) current[key] = actual;
  }
  const [first] = Object.keys(current);
  if (first === undefined) return;
  throw preconditionFailed(
    (m) => m.inventory.spoolChanged(first),
    current,
    Object.keys(current).map((key) => ({
      path: `if_current.${key}`,
      message: (m) => m.inventory.spoolChangedShort,
    })),
  );
}

/** Import: no two items of the file may share a value. Expects the spool fields in their stored form. */
export function assertSpoolIdsUniqueInFile(
  items: readonly { id: number; attributes: Attributes }[],
  prefix = '',
): void {
  for (const key of UNIQUE_SPOOL_KEYS) {
    const seen = new Map<string, number>();
    for (const item of items) {
      const value = item.attributes[key];
      if (typeof value !== 'string') continue;
      const first = seen.get(value);
      if (first !== undefined) {
        throw conflict(
          (m) => m.inventory.spoolIdTwiceInFile(key, value, first, item.id),
          [
            {
              path: `${prefix}items.${items.indexOf(item)}.attributes.${key}`,
              message: (m) => m.inventory.spoolIdTwiceInFile(key, value, first, item.id),
            },
          ],
        );
      }
      seen.set(value, item.id);
    }
  }
}

/**
 * The item that carries an NFC tag or an original Bambu spool, for the bridge. The input is normalised as when
 * writing; an invalid value is a 400, no such item a 404.
 */
export async function findBySpoolId(db: D1Database, key: UniqueSpoolKey, input: string): Promise<Item> {
  const value = key === NFC_UID_KEY ? normalizeNfcUid(input) : normalizeTrayUuid(input);
  if (value === null) {
    const message: Msg = (m) => m.inventory.spoolFieldInvalid(key);
    throw validationError((m) => `${message(m)}.`, [{ path: key, message }]);
  }
  const row = await db
    .prepare(
      `WITH RECURSIVE ${LOCATION_TREE_CTE}
       SELECT ${ITEM_COLUMNS}
       FROM items i LEFT JOIN loc_tree t ON t.id = i.location_id
       WHERE ${KEY_EXPRESSION[key]} = ?
       LIMIT 1`,
    )
    .bind(value)
    .first<ItemRow>();
  if (!row) throw notFound((m) => m.inventory.spoolNotFound(key, value));
  return mapItem(row);
}
