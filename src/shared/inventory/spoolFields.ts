// Spool fields of filament items (AP-32): what the bridge at the printer needs to recognise a spool and to set up an
// AMS slot for it. Stored in `attributes` like every other value; the rules live here, for the client and the Worker.
//
// nfc_uid          UID of the spool's own NFC tag (an NTAG sticker on a third-party spool, or one of the two tags
//                  of an original Bambu spool). Unique across all items.
// bambu_tray_uuid  Spool ID of an original Bambu spool as the AMS reports it (`tray_uuid`). Unique across all items.
// tray_info_idx    Bambu filament ID (`GFL99` = generic PLA). Stored only when someone sets it; otherwise the item's
//                  `filament_id` is derived from the material (`effectiveFilamentId`).
//
// The app neither reads nor writes tags: scanning and writing happen at the bridge's touch panel, and so does linking
// a tag to a spool. In the app an admin can only remove a tag (or a Bambu ID) from a spool, on its page; the edit
// form shows both read-only.
//
// The bridge writes all three when a tag or a Bambu spool is linked at the touch panel, so a PATCH treats them apart
// from the other attributes (`mergeAttributesPatch`): left out, a spool field keeps its stored value. An edit form
// opened before the link thus cannot wipe what the bridge wrote in the meantime. The gross weight of a filament
// follows the same rule, since `adjust` and `weigh` change it (`keptAttributeKeys`).

import type { Attributes, AttributesPatch, ItemType } from './schemas';

export const NFC_UID_KEY = 'nfc_uid';
export const BAMBU_TRAY_UUID_KEY = 'bambu_tray_uuid';
export const FILAMENT_ID_KEY = 'tray_info_idx';

/** The spool fields every filament category has (fixed in the code, like the weight fields). */
export const FILAMENT_SPOOL_KEYS: readonly string[] = [NFC_UID_KEY, BAMBU_TRAY_UUID_KEY, FILAMENT_ID_KEY];

/** Spool fields no two items may share. */
export const UNIQUE_SPOOL_KEYS = [NFC_UID_KEY, BAMBU_TRAY_UUID_KEY] as const;
export type UniqueSpoolKey = (typeof UNIQUE_SPOOL_KEYS)[number];

/** NFC UIDs come as 4 (single), 7 (double) or 10 (triple size) bytes; NTAG215 stickers have 7. */
const NFC_UID_HEX_LENGTHS = [8, 14, 20];
const TRAY_UUID_HEX_LENGTH = 32;
/** Spaces, colons and dashes, as readers and apps print UIDs (`04:A1:B2…`, `04 A1 B2…`, `04-A1-B2…`). */
const SEPARATORS = /[\s:-]+/g;
const HEX = /^[0-9A-F]+$/;
/**
 * Bambu's own IDs look like `GFL99` or `GFA00`; filament presets of a person get IDs like `P4d64437`, so the case is
 * kept as given.
 */
const FILAMENT_ID_PATTERN = /^[A-Za-z0-9]{2,16}$/;

const hexDigits = (value: string): string => value.replace(SEPARATORS, '').toUpperCase();

/** NFC UID in its stored form (`04A1B2C3D4E5F6`), or `null` when it is no UID. */
export function normalizeNfcUid(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const hex = hexDigits(value);
  return HEX.test(hex) && NFC_UID_HEX_LENGTHS.includes(hex.length) ? hex : null;
}

/** Bambu spool ID in its stored form (32 hex digits, upper case), or `null` when it is none. */
export function normalizeTrayUuid(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const hex = hexDigits(value);
  // The AMS reports all zeros for a slot without a Bambu spool.
  return HEX.test(hex) && hex.length === TRAY_UUID_HEX_LENGTH && /[^0]/.test(hex) ? hex : null;
}

/** Bambu filament ID as stored (trimmed), or `null` when it cannot be one. */
export function normalizeFilamentId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  return FILAMENT_ID_PATTERN.test(id) ? id : null;
}

/**
 * Default Bambu filament ID per material: the generic profile of the material. Keys are the material options of the
 * built-in category “Filament” (migration 0005); change the table here, the rest follows.
 *
 * Source: the IDs are facts of Bambu Lab's filament catalogue, checked against `filaments.json` of the Home Assistant
 * integration ha-bambulab (MIT licence, custom_components/bambu_lab/pybambu/filaments.json, 2026-12-18): GFL99
 * Generic PLA, GFG99 Generic PETG, GFU99 Generic TPU, GFB99 Generic ABS, GFB98 Generic ASA, GFN99 Generic PA,
 * GFC99 Generic PC. There is no generic matte profile (only Bambu's own PLA Matte GFA01 and PETG Matte GFG03), so a
 * matte third-party filament gets the generic profile of its base material. TPU gets the generic TPU (soft TPU runs
 * from the external spool), not “TPU for AMS” (GFU98); set that by hand for an AMS-capable TPU.
 */
export const DEFAULT_FILAMENT_IDS: Readonly<Record<string, string>> = {
  PLA: 'GFL99',
  'PLA Matte': 'GFL99',
  PETG: 'GFG99',
  'PETG Matte': 'GFG99',
  TPU: 'GFU99',
  ABS: 'GFB99',
  ASA: 'GFB98',
  PA: 'GFN99',
  PC: 'GFC99',
};

/**
 * Default Bambu filament ID of a fibre-filled material (carbon fibre `CF`, glass fibre `GF`): the generic profile of
 * that variant, keyed `<base material>-<fibre>`. Same source as above (ha-bambulab `filaments.json`, MIT,
 * 2026-12-18), only the `Generic …` entries: GFL98 Generic PLA-CF, GFG98 Generic PETG-CF, GFN98 Generic PA-CF,
 * GFN97 Generic PPA-CF, GFN96 Generic PPA-GF, GFP96 Generic PP-CF, GFP95 Generic PP-GF, GFP98 Generic PE-CF,
 * GFT98 Generic PPS-CF. A fibre variant without a generic profile (ABS-GF, ASA-CF, PA-GF, PC-CF) gets the one of its
 * base material; Bambu's own fibre filaments (PETG-CF GFG50, PAHT-CF GFN04, …) are set by hand.
 */
export const DEFAULT_FIBRE_FILAMENT_IDS: Readonly<Record<string, string>> = {
  'PLA-CF': 'GFL98',
  'PETG-CF': 'GFG98',
  'PA-CF': 'GFN98',
  'PPA-CF': 'GFN97',
  'PPA-GF': 'GFN96',
  'PP-CF': 'GFP96',
  'PP-GF': 'GFP95',
  'PE-CF': 'GFP98',
  'PPS-CF': 'GFT98',
};

/**
 * Default Bambu filament ID of materials and variants the built-in category does not offer as options: their
 * generic profile. Same source as above (ha-bambulab `filaments.json`, MIT, 2026-12-18), only the `Generic …`
 * entries: GFL96 Generic PLA Silk, GFL95 Generic PLA High Speed, GFG96 Generic PETG HF, GFG97 Generic PCTG, GFP97
 * Generic PP, GFP99 Generic PE, GFT97 Generic PPS, GFS98 Generic HIPS, GFS99 Generic PVA, GFS97 Generic BVOH, GFR98
 * Generic PHA, GFR99 Generic EVA.
 */
export const DEFAULT_EXTRA_FILAMENT_IDS: Readonly<Record<string, string>> = {
  'PLA Silk': 'GFL96',
  'PLA High Speed': 'GFL95',
  'PETG HF': 'GFG96',
  PCTG: 'GFG97',
  PP: 'GFP97',
  PE: 'GFP99',
  PPS: 'GFT97',
  HIPS: 'GFS98',
  PVA: 'GFS99',
  BVOH: 'GFS97',
  PHA: 'GFR98',
  EVA: 'GFR99',
};

/** Words of a material in upper case: “PETG-CF”, “PETG CF” and “petg+cf” are the same. */
const materialWords = (value: string): string[] =>
  value
    .toUpperCase()
    .split(/[\s+\-/]+/)
    .filter((word) => word !== '');
const wordsKey = (words: readonly string[]): string => words.join(' ');
const DEFAULTS_BY_KEY = new Map(
  [...Object.entries(DEFAULT_FILAMENT_IDS), ...Object.entries(DEFAULT_EXTRA_FILAMENT_IDS)].map(([m, id]) => [
    wordsKey(materialWords(m)),
    id,
  ]),
);
/** The fibre of a word: `CF`, `rCF` (recycled) and `CF15` are carbon fibre, `GF` and `GF30` glass fibre. */
const fibreOf = (word: string): 'CF' | 'GF' | null =>
  /^R?CF\d*$/.test(word) ? 'CF' : /^GF\d*$/.test(word) ? 'GF' : null;
/** Polyamides by their type (PA6, PA12, PA612, PAHT) share the generic PA profiles; PPA is a material of its own. */
const baseOf = (word: string): string => (/^PA(?:\d+|HT)$/.test(word) ? 'PA' : word);

/**
 * Default filament ID for a material, `null` when the tables have none. Case, spacing and separators do not matter
 * (“PETG-HF” = “PETG HF”). A fibre-filled material gets the generic profile of its variant (“PETG-CF”, “PA6 CF” →
 * Generic PETG-CF, PA-CF); otherwise the longest leading words the tables name decide (“PLA Silk Rainbow” → PLA
 * Silk; “PLA+”, “ASA-CF” → the generic PLA or ASA).
 */
export function defaultFilamentId(material: unknown): string | null {
  if (typeof material !== 'string') return null;
  const [first, ...rest] = materialWords(material);
  if (first === undefined) return null;
  const words = [baseOf(first), ...rest];
  const exact = DEFAULTS_BY_KEY.get(wordsKey(words));
  if (exact) return exact;
  for (const word of rest) {
    const fibre = fibreOf(word);
    const id = fibre ? DEFAULT_FIBRE_FILAMENT_IDS[`${words[0]}-${fibre}`] : undefined;
    if (id) return id;
  }
  for (let count = words.length - 1; count > 0; count -= 1) {
    const id = DEFAULTS_BY_KEY.get(wordsKey(words.slice(0, count)));
    if (id) return id;
  }
  return null;
}

/** Filament ID the bridge uses for a filament: the one set by hand, otherwise the default of its material. */
export function effectiveFilamentId(itemType: ItemType, attributes: Attributes): string | null {
  if (itemType !== 'filament') return null;
  return normalizeFilamentId(attributes[FILAMENT_ID_KEY]) ?? defaultFilamentId(attributes.material);
}

/** Gross weight of a filament spool; `adjust` and `weigh` keep it in step with the quantity. */
export const GROSS_WEIGHT_KEY = 'bruttogewicht_g';

/**
 * Attributes that others write while a client may hold an old copy of the item, so that a PATCH keeps them when it
 * leaves them out: the spool fields (the bridge links tags and Bambu spools) and, for filament, the gross weight
 * (`adjust`, `weigh` and the usage the bridge books change it). For parts and tools the gross weight is an ordinary
 * attribute.
 */
export function keptAttributeKeys(itemType: ItemType): readonly string[] {
  return itemType === 'filament' ? [...FILAMENT_SPOOL_KEYS, GROSS_WEIGHT_KEY] : FILAMENT_SPOOL_KEYS;
}

/**
 * The attributes after a PATCH of an item of `itemType`: `sent` replaces `stored` as a whole, except the keys of
 * `keptAttributeKeys`. One of those `sent` leaves out keeps its stored value; `null` removes a key (an empty text
 * removes a spool field too, in `normalizeSpoolFields`). `kept` names the keys taken from `stored`.
 */
export function mergeAttributesPatch(
  stored: Attributes,
  sent: AttributesPatch,
  itemType: ItemType,
): { attributes: Attributes; kept: string[] } {
  const attributes: Attributes = {};
  for (const [key, value] of Object.entries(sent)) {
    if (value !== null) attributes[key] = value;
  }
  const kept: string[] = [];
  for (const key of keptAttributeKeys(itemType)) {
    if (key in sent) continue;
    kept.push(key);
    const value = stored[key];
    if (value !== undefined) attributes[key] = value;
  }
  return { attributes, kept };
}

/**
 * The attributes of `next` as a PATCH sends them after an edit of `stored` into an item of `itemType`: the keys of
 * `keptAttributeKeys` only when they changed, a removed one as `null`. The other attributes come back as they are.
 */
export function changedKeptAttributes(
  stored: Attributes,
  next: Attributes,
  itemType: ItemType,
): AttributesPatch {
  const result: AttributesPatch = { ...next };
  for (const key of keptAttributeKeys(itemType)) {
    const value = next[key];
    if (value === stored[key]) delete result[key];
    else if (value === undefined) result[key] = null;
  }
  return result;
}

export type SpoolFieldIssueCode = 'invalid' | 'filament_only';

export interface SpoolFieldIssue {
  key: string;
  code: SpoolFieldIssueCode;
}

const NORMALIZERS: Record<string, (value: unknown) => string | null> = {
  [NFC_UID_KEY]: normalizeNfcUid,
  [BAMBU_TRAY_UUID_KEY]: normalizeTrayUuid,
  [FILAMENT_ID_KEY]: normalizeFilamentId,
};

/** A value of a spool field in its stored form, `null` when it is none (an empty text is none). */
export function normalizeSpoolFieldValue(key: string, value: string | null): string | null {
  if (value === null || value.trim() === '') return null;
  return NORMALIZERS[key]?.(value) ?? null;
}

/**
 * Brings the spool fields into their stored form. An empty value removes the key (an empty text would collide in the
 * unique index). Parts cannot carry spool fields; an invalid value is an issue, and the attributes come back with it
 * unchanged. Returns the same object when nothing changes.
 */
export function normalizeSpoolFields(
  itemType: ItemType,
  attributes: Attributes,
): { attributes: Attributes; issues: SpoolFieldIssue[] } {
  const issues: SpoolFieldIssue[] = [];
  let result = attributes;
  for (const key of FILAMENT_SPOOL_KEYS) {
    if (!(key in attributes)) continue;
    const value = attributes[key];
    if (typeof value === 'string' && value.trim() === '') {
      if (result === attributes) result = { ...attributes };
      delete result[key];
      continue;
    }
    if (itemType !== 'filament') {
      issues.push({ key, code: 'filament_only' });
      continue;
    }
    const normalized = NORMALIZERS[key]?.(value) ?? null;
    if (normalized === null) issues.push({ key, code: 'invalid' });
    else if (normalized !== value) {
      if (result === attributes) result = { ...attributes };
      result[key] = normalized;
    }
  }
  return { attributes: result, issues };
}
