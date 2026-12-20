// Inventory (admin section): the single source for validation, types and OpenAPI (via `.meta({ id })`). Pure zod,
// no Hono. Errors, sign-in, tokens and backups use the schemas of the printing queue (../schemas.ts).
import { z } from 'zod';
import type { InventoryValidationKey } from '../i18n/api';
import { MAX_CATEGORY_FIELDS, MAX_SUMMARY_KEYS } from './categories';
import { IMAGE_KEY_PATTERN } from './images';
import {
  CATEGORY_NAME_MAX_LENGTH,
  INVENTORY_VALIDATION_PREFIX,
  ITEM_PAGE_MAX,
  MAX_ATTRIBUTES,
  NAME_MAX_LENGTH,
  SLICER_PRESET_MAX_LENGTH,
} from './limits';
import { PRICE_MAX } from './price';

export { MAX_ATTRIBUTES, NAME_MAX_LENGTH, SLICER_PRESET_MAX_LENGTH } from './limits';

// Own messages are keys of the section `inventory.validation` in the API catalog (i18n/api); the worker translates
// them per request (zodToAppError). zod's built-in messages come in the instance's default language.
const msg = (key: InventoryValidationKey) => `${INVENTORY_VALIDATION_PREFIX}${key}`;

// ---------------------------------------------------------------------------------------------------------
// Basic types
// ---------------------------------------------------------------------------------------------------------

export const ITEM_TYPES = ['part', 'filament', 'tool'] as const;
export const ItemTypeSchema = z.enum(ITEM_TYPES).meta({
  id: 'ItemType',
  description:
    '`part` = component or small part, `filament` = 3D printing filament (unit always g), `tool` = workshop tool',
});
export type ItemType = z.infer<typeof ItemTypeSchema>;

export const StockLevelSchema = z.enum(['low', 'medium', 'high']).meta({
  id: 'StockLevel',
  description:
    'Estimated stock for parts that are not counted (UI: Low / Medium / High). ' +
    '`low` counts as “running low”. `null` = counted, then `quantity` applies.',
});
export type StockLevel = z.infer<typeof StockLevelSchema>;

export const ATTRIBUTE_KEY_PATTERN = /^[a-z][a-z0-9_]*$/;

export const AttributeValueSchema = z.union([z.string().max(500), z.number(), z.boolean()], {
  error: msg('attribute_value'),
});
export type AttributeValue = z.infer<typeof AttributeValueSchema>;

export const AttributesSchema = z
  .record(z.string().max(64).regex(ATTRIBUTE_KEY_PATTERN), AttributeValueSchema, {
    error: (issue) => (issue.code === 'invalid_key' ? msg('attribute_key') : undefined),
  })
  .refine((attrs) => Object.keys(attrs).length <= MAX_ATTRIBUTES, {
    error: msg('too_many_attributes'),
  })
  .meta({
    id: 'Attributes',
    description:
      'Flat object. Keys in German, snake_case, without umlauts, the unit as a suffix (e.g. `laenge_mm`).',
    example: { gewinde: 'M3', laenge_mm: 10, material: 'Stainless steel A2' },
  });
export type Attributes = z.infer<typeof AttributesSchema>;

/**
 * `attributes` of a PATCH: like `Attributes`, and `null` removes a key. The spool fields and the gross weight of
 * filament keep their stored value when the request leaves them out (`mergeAttributesPatch` in `spoolFields.ts`);
 * every other key is replaced.
 */
export const AttributesPatchSchema = z
  .record(z.string().max(64).regex(ATTRIBUTE_KEY_PATTERN), AttributeValueSchema.nullable(), {
    error: (issue) => (issue.code === 'invalid_key' ? msg('attribute_key') : undefined),
  })
  .refine((attrs) => Object.keys(attrs).length <= MAX_ATTRIBUTES, {
    error: msg('too_many_attributes'),
  })
  .meta({
    id: 'AttributesPatch',
    description:
      'The new attributes as a whole, except the spool fields `nfc_uid`, `bambu_tray_uuid` and `tray_info_idx` ' +
      'and, for filament, the gross weight `bruttogewicht_g`: one left out keeps its stored value (the bridge, ' +
      '`adjust` and `weigh` write them too); `null` (or an empty text) removes a spool field. The gross weight ' +
      'follows the quantity while the empty weight `leergewicht_g` is known: `null` there leaves the quantity and ' +
      'the gross weight is derived again; without an empty weight `null` removes it. Every other key left out (or ' +
      '`null`) is removed.',
    example: { gewinde: 'M3', laenge_mm: 12 },
  });
export type AttributesPatch = z.infer<typeof AttributesPatchSchema>;

const IdSchema = z.number().int().positive();
const TimestampSchema = z.string().meta({ description: 'ISO-8601 UTC', example: '2026-12-11T14:03:00Z' });

const nameField = z
  .string()
  .trim()
  .min(1, { error: msg('name_empty') })
  .max(NAME_MAX_LENGTH, { error: msg('name_too_long') });
const notesField = z.string().max(5000).nullable();
const amountField = z
  .number()
  .min(0, { error: msg('not_negative') })
  .max(1e9);
const PRICE_DESCRIPTION =
  'Purchase price in euros. Part: per unit (`unit`). Filament: the whole spool, relative to `nenngewicht_g`. ' +
  '`null` = unknown.';
const priceField = z
  .number()
  .min(0, { error: msg('not_negative') })
  .max(PRICE_MAX, { error: msg('price_too_high') })
  .nullable();

// ---------------------------------------------------------------------------------------------------------
// Locations
// ---------------------------------------------------------------------------------------------------------

const codeDescription =
  'The number people read, search and print: `T001` parts and tools, `F001` filament, `O001` locations (a fourth ' +
  'digit after 999). Handed out by the server, never reused; the `id` stays the key of URLs and QR codes.';

export const LocationSchema = z
  .object({
    id: IdSchema,
    code: z.string().meta({ description: codeDescription, example: 'O013' }),
    name: z.string(),
    parent_id: IdSchema.nullable(),
    notes: z.string().nullable(),
    created_at: TimestampSchema,
    path: z.string().meta({ example: 'Workshop shelf › Screw assortment box' }),
    depth: z.number().int().min(0),
    item_count: z.number().int().min(0).meta({ description: 'Items directly at this location' }),
    child_count: z.number().int().min(0).meta({ description: 'Direct sub-locations' }),
  })
  .meta({ id: 'Location' });
export type Location = z.infer<typeof LocationSchema>;

const locationFields = {
  name: nameField,
  parent_id: IdSchema.nullable(),
  notes: notesField,
};

export const LocationCreateSchema = z
  .object({
    name: locationFields.name,
    parent_id: locationFields.parent_id.optional(),
    notes: locationFields.notes.optional(),
  })
  .meta({ id: 'LocationCreate', example: { name: 'Electronics box', parent_id: 1 } });
export type LocationCreate = z.infer<typeof LocationCreateSchema>;

export const LocationPatchSchema = z
  .object(locationFields)
  .partial()
  .meta({ id: 'LocationPatch', example: { parent_id: null } });
export type LocationPatch = z.infer<typeof LocationPatchSchema>;

// ---------------------------------------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------------------------------------

export const ItemSchema = z
  .object({
    id: IdSchema,
    code: z.string().meta({ description: codeDescription, example: 'T042' }),
    item_type: ItemTypeSchema,
    name: z.string(),
    category: z.string(),
    location_id: IdSchema.nullable(),
    quantity: z
      .number()
      .meta({ description: 'For filament: net weight left in g. Without meaning for estimated stock.' }),
    min_quantity: z.number().nullable(),
    stock_level: StockLevelSchema.nullable(),
    unit: z.string(),
    price: z.number().nullable().meta({ description: PRICE_DESCRIPTION, example: 0.12 }),
    image_key: z.string().nullable(),
    notes: z.string().nullable(),
    attributes: AttributesSchema,
    weighed_at: TimestampSchema.nullable().meta({
      description:
        'Filament: when the spool was last weighed (`weigh`, or a gross weight typed into its form); `null`: ' +
        'never, and always for parts and tools. Part of the export and the backup, so a restore keeps it.',
    }),
    created_at: TimestampSchema,
    updated_at: TimestampSchema,
    location_path: z.string().nullable().meta({ example: 'Workshop shelf › Screw assortment box' }),
    is_low: z.boolean().meta({
      description:
        'Estimated: `stock_level = low`. Counted: `min_quantity` set and `quantity <= min_quantity`.',
    }),
    filament_id: z
      .string()
      .nullable()
      .meta({
        description:
          'Filament: the Bambu filament ID to use (`tray_info_idx` of an AMS slot): `attributes.tray_info_idx` ' +
          'when set, otherwise the default of `attributes.material` (e.g. `GFL99` for PLA). `null` for parts and ' +
          'for a material without a default.',
        example: 'GFL99',
      }),
    slicer_preset: z
      .string()
      .nullable()
      .meta({
        description:
          'Filament: the name of the OrcaSlicer filament preset for this spool, from its category ' +
          '(`slicer_preset` of the category: one per filament type). The bridge passes it on per AMS slot. ' +
          '`null` when the category has none, and for parts and tools.',
        example: 'Sunlu PLA+ @BBL P2S',
      }),
  })
  .meta({ id: 'Item' });
export type Item = z.infer<typeof ItemSchema>;

// Base without defaults: otherwise `.partial()` in zod 4 would insert the defaults into PATCH requests.
const itemFields = {
  item_type: ItemTypeSchema,
  name: nameField,
  category: z
    .string()
    .trim()
    .min(1, { error: msg('category_empty') })
    .max(100),
  location_id: IdSchema.nullable(),
  quantity: amountField,
  min_quantity: amountField.nullable(),
  stock_level: StockLevelSchema.nullable(),
  unit: z.string().trim().min(1).max(20),
  price: priceField.meta({
    description: `${PRICE_DESCRIPTION} Up to 4 decimal places; rounded to them.`,
  }),
  notes: notesField,
  attributes: AttributesSchema,
};

export const ItemCreateSchema = z
  .object({
    ...itemFields,
    name: itemFields.name.optional().meta({
      description:
        'Required for parts. Optional for filament: if it is missing, it is built from `material`, `zusatz` and ' +
        '`farbe_name`, e.g. “PLA Basic White”.',
    }),
    item_type: itemFields.item_type.default('part'),
    category: itemFields.category.optional().meta({
      description: 'Default: `Sonstiges` for parts, `Filament` for filament, `Werkzeug` for tools.',
    }),
    location_id: itemFields.location_id.optional(),
    quantity: itemFields.quantity.default(0),
    min_quantity: itemFields.min_quantity.optional(),
    stock_level: itemFields.stock_level.optional(),
    unit: itemFields.unit.optional().meta({
      description: 'Default: the unit of the category, otherwise `Stk`. Always `g` for filament.',
    }),
    price: itemFields.price.optional(),
    notes: itemFields.notes.optional(),
    attributes: itemFields.attributes.default({}),
  })
  .meta({
    id: 'ItemCreate',
    example: {
      name: 'Nut M3',
      category: 'Nuts',
      location_id: 2,
      quantity: 100,
      min_quantity: 20,
      price: 0.04,
      attributes: { gewinde: 'M3', form: 'Hexagon', material: 'Stainless steel A2' },
    },
  });
export type ItemCreate = z.infer<typeof ItemCreateSchema>;
export type ItemCreateInput = z.input<typeof ItemCreateSchema>;

export const ItemPatchSchema = z
  .object({ ...itemFields, attributes: AttributesPatchSchema })
  .partial()
  .meta({
    id: 'ItemPatch',
    description:
      '`attributes` is replaced as a whole, except the spool fields and the gross weight of filament: one left out ' +
      'keeps its stored value, `null` removes a spool field (the gross weight is derived again from quantity and ' +
      'empty weight). Better change quantities through `adjust`/`weigh`.',
    example: { name: 'Socket head screw M3×12', attributes: { gewinde: 'M3', laenge_mm: 12 } },
  });
export type ItemPatch = z.infer<typeof ItemPatchSchema>;

export const AdjustSchema = z
  .object({
    delta: z.number().min(-1e9).max(1e9).meta({ description: 'Positive = added, negative = taken out' }),
  })
  .meta({ id: 'Adjust', example: { delta: -5 } });
export type Adjust = z.infer<typeof AdjustSchema>;

export const WeighSchema = z
  .object({
    bruttogewicht_g: z
      .number()
      .min(0, { error: msg('weight_not_negative') })
      .max(100_000)
      .meta({ description: 'The spool including its filament, in g' }),
  })
  .meta({ id: 'Weigh', example: { bruttogewicht_g: 812 } });
export type Weigh = z.infer<typeof WeighSchema>;

export const ItemListQuerySchema = z.object({
  q: z.string().max(200).optional().meta({
    description: 'Search terms; every word must occur (name, category, notes, location, attribute values)',
  }),
  type: ItemTypeSchema.optional(),
  category: z.string().max(100).optional(),
  location_id: z.coerce
    .number()
    .int()
    .positive()
    .optional()
    .meta({ description: 'Only directly at this location' }),
  low: z.enum(['1', '0', 'true', 'false']).optional().meta({ description: '`1` = only “running low”' }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(ITEM_PAGE_MAX)
    .optional()
    .meta({
      description: `Page size (at most ${ITEM_PAGE_MAX}). Without it: all matching items.`,
    }),
  offset: z.coerce
    .number()
    .int()
    .min(0)
    .optional()
    .meta({ description: 'Items to skip, in the order of the list (name, then id). Default 0.' }),
});
export type ItemListQuery = z.infer<typeof ItemListQuerySchema>;

export const SpoolLookupQuerySchema = z.object({
  nfc_uid: z.string().max(100).optional().meta({
    description: 'UID of the NFC tag; spaces, colons and dashes are ignored, case does not matter',
    example: '04:A1:B2:C3:D4:E5:F6',
  }),
  bambu_tray_uuid: z.string().max(100).optional().meta({
    description: 'Spool ID of an original Bambu spool as the AMS reports it (32 hex digits)',
  }),
});
export type SpoolLookupQuery = z.infer<typeof SpoolLookupQuerySchema>;

const spoolFieldValue = (description: string) =>
  z
    .string()
    .max(100)
    .nullable()
    .optional()
    .meta({ description: `${description}; \`null\` or "" removes it` });

export const SpoolFieldsPatchSchema = z
  .object({
    nfc_uid: spoolFieldValue('UID of the NFC tag, normalised as when writing an item'),
    bambu_tray_uuid: spoolFieldValue('Spool ID of an original Bambu spool (32 hex digits)'),
    tray_info_idx: spoolFieldValue('Bambu filament ID, e.g. `GFA00`'),
  })
  .meta({
    id: 'SpoolFieldsPatch',
    description: 'Only the spool fields sent change; every other attribute of the item stays as it is.',
    example: { nfc_uid: '04A1B2C3D4E5F6', tray_info_idx: 'GFA00' },
  });
export type SpoolFieldsPatch = z.infer<typeof SpoolFieldsPatchSchema>;

const currentSpoolField = (description: string) =>
  z.string().max(100).nullable().optional().meta({ description });

export const SpoolFieldsConditionSchema = z
  .object({
    nfc_uid: currentSpoolField('The NFC tag UID the caller read; `null` or "" = the item has none'),
    bambu_tray_uuid: currentSpoolField(
      'The Bambu spool ID the caller read; `null` or "" = the item has none',
    ),
    tray_info_idx: currentSpoolField('The Bambu filament ID the caller read; `null` or "" = none stored'),
  })
  .meta({
    id: 'SpoolFieldsCondition',
    description:
      'What the caller read: the write is made only if every field named still has this value (compared in ' +
      'the stored form, so case and separators of a UID do not matter).',
    example: { nfc_uid: null },
  });
export type SpoolFieldsCondition = z.infer<typeof SpoolFieldsConditionSchema>;

export const SpoolFieldsWriteSchema = SpoolFieldsPatchSchema.extend({
  if_current: SpoolFieldsConditionSchema.optional().meta({
    description:
      'Optional precondition. Without it the write is unconditional. With it, one statement writes only if the ' +
      'fields named still have the values read (`null` = only if empty); otherwise 409 `precondition_failed` ' +
      'with the stored values in `error.current` and nothing is written.',
  }),
}).meta({
  id: 'SpoolFieldsWrite',
  description:
    'The spool fields to set (see `SpoolFieldsPatch`) and, optionally, `if_current`, the values the caller read.',
  example: { nfc_uid: '04A1B2C3D4E5F6', if_current: { nfc_uid: null } },
});
export type SpoolFieldsWrite = z.infer<typeof SpoolFieldsWriteSchema>;

export const ItemListSchema = z.object({ items: z.array(ItemSchema) }).meta({ id: 'ItemList' });

export const LocationListSchema = z
  .object({ locations: z.array(LocationSchema) })
  .meta({ id: 'LocationList' });

export const LocationDetailSchema = LocationSchema.extend({
  children: z.array(LocationSchema),
  items: z.array(ItemSchema),
}).meta({ id: 'LocationDetail' });
export type LocationDetail = z.infer<typeof LocationDetailSchema>;

// ---------------------------------------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------------------------------------

export const FieldKindSchema = z.enum(['text', 'number', 'range', 'select', 'color']).meta({
  id: 'FieldKind',
  description:
    '`select` = text with suggestions from `options`; free input stays possible. ' +
    '`range` = a numeric range with an optional `unit`, stored as the text `"230–250"` (en dash) or `"240"` ' +
    'when both ends are the same; the API also accepts `230-250`, `230 to 250` or a plain number and writes ' +
    'the canonical form back',
});
export type FieldKind = z.infer<typeof FieldKindSchema>;

export const FieldDefSchema = z
  .object({
    key: z
      .string()
      .max(64)
      .regex(ATTRIBUTE_KEY_PATTERN, { error: msg('field_key_pattern') })
      .meta({ description: 'Attribute key, e.g. `laenge_mm`' }),
    label: z
      .string()
      .trim()
      .min(1, { error: msg('label_empty') })
      .max(60),
    kind: FieldKindSchema,
    unit: z.string().trim().min(1).max(20).optional().meta({ description: 'Only for `number` and `range`' }),
    options: z
      .array(z.string().trim().min(1).max(100))
      .max(100)
      .optional()
      .meta({ description: 'Only for `select`' }),
    default: AttributeValueSchema.optional().meta({ description: 'Preset value for new items' }),
  })
  .meta({ id: 'FieldDef' });
export type FieldDef = z.infer<typeof FieldDefSchema>;

export const CategorySchema = z
  .object({
    id: IdSchema,
    name: z.string(),
    item_type: ItemTypeSchema.meta({ description: 'Which kind of items the category is meant for' }),
    unit: z.string().meta({ description: 'Default unit of new items (filament: always `g`)' }),
    estimate: z.boolean().meta({ description: 'New items are estimated instead of counted by default' }),
    fields: z.array(FieldDefSchema).meta({
      description:
        'Fields of the form, in this order. Filament categories also always have ' +
        '`nenngewicht_g`, `leergewicht_g` and `bruttogewicht_g`.',
    }),
    summary: z
      .array(z.string())
      .meta({ description: 'Attribute keys for the chips on the card (at most 4)' }),
    slicer_preset: z
      .string()
      .nullable()
      .meta({
        description:
          'Filament categories: the name of the OrcaSlicer filament preset for the spools of this category (a ' +
          'filament type, e.g. one third-party PETG), exactly as OrcaSlicer names it. Every item of the category ' +
          'carries it as `slicer_preset`; the bridge passes it on per AMS slot. `null` = none.',
        example: 'Sunlu PLA+ @BBL P2S',
      }),
    item_count: z.number().int().min(0).meta({ description: 'Items in this category' }),
    created_at: TimestampSchema,
    updated_at: TimestampSchema,
  })
  .meta({ id: 'Category' });
export type Category = z.infer<typeof CategorySchema>;

/** What the form and the display need of a category. */
export type CategoryTemplate = Pick<
  Category,
  'name' | 'item_type' | 'unit' | 'estimate' | 'fields' | 'summary'
>;

// Base without defaults (see itemFields).
const categoryFields = {
  name: z
    .string()
    .trim()
    .min(1, { error: msg('name_empty') })
    .max(CATEGORY_NAME_MAX_LENGTH, { error: msg('category_name_too_long') }),
  unit: z.string().trim().min(1).max(20),
  estimate: z.boolean(),
  fields: z.array(FieldDefSchema).max(MAX_CATEGORY_FIELDS, { error: msg('too_many_fields') }),
  summary: z.array(z.string()).max(MAX_SUMMARY_KEYS, { error: msg('too_many_summary') }),
  slicer_preset: z
    .string()
    .trim()
    .max(SLICER_PRESET_MAX_LENGTH, { error: msg('slicer_preset_too_long') })
    // One line of text: spaces, brackets, `@` and the like are part of OrcaSlicer's names, control characters not.
    .regex(/^[^\p{Cc}]*$/u, { error: msg('slicer_preset_line') })
    .nullable()
    .meta({
      description:
        'Filament categories only: name of the OrcaSlicer filament preset, as OrcaSlicer shows it (not checked ' +
        `against OrcaSlicer). Trimmed, at most ${SLICER_PRESET_MAX_LENGTH} characters, one line; \`null\` or "" ` +
        'removes it.',
      example: 'Sunlu PLA+ @BBL P2S',
    }),
};

export const CategoryCreateSchema = z
  .object({
    name: categoryFields.name,
    item_type: ItemTypeSchema.default('part'),
    unit: categoryFields.unit.optional().meta({ description: 'Default: `Stk`, always `g` for filament' }),
    estimate: categoryFields.estimate.default(false),
    fields: categoryFields.fields.default([]),
    summary: categoryFields.summary.default([]),
    slicer_preset: categoryFields.slicer_preset.optional(),
  })
  .meta({
    id: 'CategoryCreate',
    example: {
      name: 'Cables',
      unit: 'm',
      fields: [
        { key: 'querschnitt_mm2', label: 'Cross-section', kind: 'number', unit: 'mm²' },
        { key: 'farbe', label: 'Colour', kind: 'select', options: ['Red', 'Black'] },
      ],
      summary: ['querschnitt_mm2', 'farbe'],
    },
  });
export type CategoryCreate = z.infer<typeof CategoryCreateSchema>;
export type CategoryCreateInput = z.input<typeof CategoryCreateSchema>;

export const CategoryPatchSchema = z
  .object(categoryFields)
  .partial()
  .meta({
    id: 'CategoryPatch',
    description:
      '`fields` and `summary` are replaced as a whole. Renaming changes the category of all items ' +
      'concerned. The kind (`item_type`) is fixed.',
    example: { name: 'Socket head screws' },
  });
export type CategoryPatch = z.infer<typeof CategoryPatchSchema>;

export const CategoryListSchema = z
  .object({ categories: z.array(CategorySchema) })
  .meta({ id: 'CategoryList' });

// ---------------------------------------------------------------------------------------------------------
// Export and import (restore from a backup, or the export format of the former inventory app ≤ 1.0.0), status
// ---------------------------------------------------------------------------------------------------------

export const INVENTORY_TABLES = ['locations', 'categories', 'items'] as const;
export type InventoryTable = (typeof INVENTORY_TABLES)[number];

/** IDs and counters in a file: far inside the range JavaScript numbers hold exactly, with room for the margin. */
const MAX_STORED_ID = 1_000_000_000_000;
const sequenceField = z.number().int().min(0).max(MAX_STORED_ID);
const storedId = IdSchema.max(MAX_STORED_ID);

export const InventorySequencesSchema = z
  .object({ locations: sequenceField, categories: sequenceField, items: sequenceField })
  .meta({
    id: 'InventorySequences',
    description:
      'AUTOINCREMENT counter per table: the highest ID ever handed out (deleted rows included). New rows ' +
      'get a higher one, so that printed QR labels never point to another item.',
  });
export type InventorySequences = z.infer<typeof InventorySequencesSchema>;

const counterField = z.number().int().min(1).max(MAX_STORED_ID);

export const CodeCountersSchema = z.object({ T: counterField, F: counterField, O: counterField }).meta({
  id: 'CodeCounters',
  description: 'The next number per code letter: it only grows, so a code is never handed out twice.',
});
export type CodeCounters = z.infer<typeof CodeCountersSchema>;

export const InventoryExportSchema = z
  .object({
    locations: z.array(LocationSchema),
    categories: z.array(CategorySchema),
    items: z.array(ItemSchema),
    sequences: InventorySequencesSchema,
    code_counters: CodeCountersSchema,
  })
  .meta({
    id: 'InventoryExport',
    description: 'All locations, categories and items. Photos are not included; they are in R2.',
  });
export type InventoryExport = z.infer<typeof InventoryExportSchema>;

// The import reads only what is stored: derived fields of an export (`path`, `depth`, counts, `location_path`,
// `is_low`) are unknown keys here and dropped. It checks what the tables themselves require and nothing more, so
// that every row the exporting database accepted comes over unchanged (no trimming, no length limits). Two
// exceptions: an item needs a category name, because the import creates the category if the file does not have
// it. And a photo key must be one the app itself hands out (`items/{id}/{uuid}.webp`): deleting an item deletes
// that object from the bucket, so no other key may get in through a file.
/** As the CHECK `length(trim(name)) > 0` of the tables: SQLite's trim() removes spaces only. */
const nonBlank = (key: InventoryValidationKey) =>
  z.string().refine((value) => /[^ ]/.test(value), { error: msg(key) });
const storedTimestamp = z.string();
/** A time as `nowIso` writes it, or any ISO-8601 instant: a file from a hand or another tool must still be one. */
const storedInstant = z
  .string()
  .refine(
    (value) =>
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(value) &&
      !Number.isNaN(Date.parse(value)),
    {
      error: msg('timestamp_invalid'),
    },
  );
const storedAmount = z.number().min(0, { error: msg('not_negative') });

const ImportLocationSchema = z.object({
  id: storedId,
  code: z.string().nullable().optional().meta({
    description:
      'Kept when it is a code of the row’s kind and unique in the file; otherwise a new one is given.',
  }),
  name: nonBlank('name_empty'),
  parent_id: storedId.nullable(),
  notes: z.string().nullable(),
  created_at: storedTimestamp,
});
export type ImportLocation = z.infer<typeof ImportLocationSchema>;

const ImportCategorySchema = z
  .object({
    id: storedId,
    name: nonBlank('name_empty'),
    item_type: ItemTypeSchema,
    unit: z.string(),
    estimate: z.boolean(),
    fields: z.array(FieldDefSchema),
    summary: z.array(z.string()),
    // Checked as on a category of the app; files from before migration 0011 have none.
    slicer_preset: categoryFields.slicer_preset.optional(),
    created_at: storedTimestamp,
    updated_at: storedTimestamp,
  })
  .refine((c) => c.item_type !== 'filament' || (c.unit === 'g' && !c.estimate), {
    error: msg('filament_category'),
    path: ['unit'],
  })
  .refine((c) => c.item_type === 'filament' || !c.slicer_preset, {
    error: msg('slicer_preset_filament_only'),
    path: ['slicer_preset'],
  })
  .refine((c) => c.item_type === 'part' || !c.estimate, {
    error: msg('filament_not_estimated'),
    path: ['estimate'],
  });
export type ImportCategory = z.infer<typeof ImportCategorySchema>;

const ImportItemSchema = z
  .object({
    id: storedId,
    code: z.string().nullable().optional().meta({
      description:
        'Kept when it is a code of the row’s kind and unique in the file; otherwise a new one is given.',
    }),
    item_type: ItemTypeSchema,
    name: nonBlank('name_empty'),
    category: nonBlank('category_empty'),
    location_id: storedId.nullable(),
    quantity: storedAmount,
    min_quantity: storedAmount.nullable(),
    stock_level: StockLevelSchema.nullable(),
    unit: z.string(),
    price: storedAmount.nullable(),
    image_key: z
      .string()
      .regex(IMAGE_KEY_PATTERN, { error: msg('image_key_invalid') })
      .nullable(),
    notes: z.string().nullable(),
    attributes: z.record(z.string(), AttributeValueSchema),
    // Optional: files from before migration 0013 have none (no weighing known: `NULL`).
    weighed_at: storedInstant
      .nullable()
      .optional()
      .meta({
        description:
          'When the spool was last weighed (ISO-8601); `null` or absent: never. Optional so that older exports ' +
          'and backups import unchanged.',
      }),
    created_at: storedTimestamp,
    updated_at: storedTimestamp,
  })
  .refine((item) => item.item_type !== 'filament' || item.unit === 'g', {
    error: msg('filament_unit'),
    path: ['unit'],
  })
  .refine((item) => item.item_type === 'part' || item.stock_level === null, {
    error: msg('filament_not_estimated'),
    path: ['stock_level'],
  });
export type ImportItem = z.infer<typeof ImportItemSchema>;

const ImportDataSchema = z.object({
  locations: z.array(ImportLocationSchema),
  categories: z.array(ImportCategorySchema),
  items: z.array(ImportItemSchema),
  sequences: InventorySequencesSchema.partial().optional().meta({
    description:
      'Optional: counters from the export. Applies per table when higher than the highest imported ID + 1000.',
  }),
  code_counters: CodeCountersSchema.partial().optional().meta({
    description: 'Optional: the code counters from the export; a counter is never lowered.',
  }),
});
export type InventoryImportData = z.infer<typeof ImportDataSchema>;

export const InventoryImportSchema = z
  .object({
    ...ImportDataSchema.partial().shape,
    inventory: ImportDataSchema.optional().meta({
      description: 'The inventory part of an export of this app (`GET /api/admin/export`)',
    }),
  })
  .refine(
    (file) =>
      file.inventory !== undefined ||
      (file.locations !== undefined && file.categories !== undefined && file.items !== undefined),
    { error: msg('import_shape') },
  )
  .meta({
    id: 'InventoryImport',
    description:
      'Either the export of the former inventory app (`locations`, `categories`, `items` at the top level) or ' +
      'an export of this app (`inventory` with the same three lists). Derived fields (`path`, `depth`, ' +
      '`item_count`, `child_count`, `location_path`, `is_low`, `filament_id`) and everything else in the file are ' +
      'ignored.',
  });
export type InventoryImport = z.infer<typeof InventoryImportSchema>;

export const InventoryImportQuerySchema = z.object({
  replace: z.enum(['1', '0', 'true', 'false']).optional().meta({
    description: '`true` = explicitly replace the existing locations, categories and items',
  }),
});

const countField = z.number().int().min(0);

export const InventoryCountsSchema = z
  .object({ locations: countField, categories: countField, items: countField })
  .meta({ id: 'InventoryCounts' });
export type InventoryCounts = z.infer<typeof InventoryCountsSchema>;

export const InventoryImportResultSchema = z
  .object({
    imported: InventoryCountsSchema.meta({ description: 'Rows from the file' }),
    added_categories: z.array(z.string()).meta({
      description:
        'Created in addition: “Filament”, “Werkzeug” and “Sonstiges” if they were missing, and categories that items name ' +
        'but the file does not contain',
    }),
    replaced: InventoryCountsSchema.meta({ description: 'Rows that were there before and were replaced' }),
    sequences: InventorySequencesSchema,
  })
  .meta({ id: 'InventoryImportResult' });
export type InventoryImportResult = z.infer<typeof InventoryImportResultSchema>;

export const InventoryStatusSchema = z
  .object({
    counts: InventoryCountsSchema,
    sequences: InventorySequencesSchema,
    public_base_url: z
      .string()
      .nullable()
      .meta({ description: 'Base URL for QR labels (`PUBLIC_BASE_URL`), `null` = the origin of the app' }),
  })
  .meta({ id: 'InventoryStatus' });
export type InventoryStatus = z.infer<typeof InventoryStatusSchema>;
