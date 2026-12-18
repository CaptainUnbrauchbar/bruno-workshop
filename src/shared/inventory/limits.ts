// Limits that also appear in messages. Without zod, so that the catalogs can import them without pulling zod into
// the client (schemas.ts re-exports them).

export const NAME_MAX_LENGTH = 200;
export const MAX_ATTRIBUTES = 50;
export const CATEGORY_NAME_MAX_LENGTH = 100;
/** Name of an OrcaSlicer filament preset (`categories.slicer_preset`), e.g. “Sunlu PLA+ @BBL P2S 0.4 nozzle”. */
export const SLICER_PRESET_MAX_LENGTH = 120;
/** Largest page of `GET …/items?limit=`. */
export const ITEM_PAGE_MAX = 500;

/** Prefix of the inventory's own zod message keys, see `InventoryValidationKey` in src/shared/i18n/api. */
export const INVENTORY_VALIDATION_PREFIX = 'inventory.';
