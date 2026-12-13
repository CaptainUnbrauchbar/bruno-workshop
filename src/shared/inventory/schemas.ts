// Inventory (admin section): the single source for validation, types and OpenAPI (via `.meta({ id })`). Pure zod,
// no Hono. Errors, sign-in, tokens and backups use the schemas of the printing queue (../schemas.ts).
import { z } from 'zod';
import type { InventoryValidationKey } from '../i18n/api';
import { MAX_CATEGORY_FIELDS, MAX_SUMMARY_KEYS } from './categories';
import { IMAGE_KEY_PATTERN } from './images';
import {
  CATEGORY_NAME_MAX_LENGTH,
  INVENTORY_VALIDATION_PREFIX,
  MAX_ATTRIBUTES,
  NAME_MAX_LENGTH,
} from './limits';
import { PRICE_MAX } from './price';

export { MAX_ATTRIBUTES, NAME_MAX_LENGTH } from './limits';

// Own messages are keys of the section `inventory.validation` in the API catalog (i18n/api); the worker translates
// them per request (zodToAppError). zod's built-in messages come in the instance's default language.
const msg = (key: InventoryValidationKey) => `${INVENTORY_VALIDATION_PREFIX}${key}`;

// ---------------------------------------------------------------------------------------------------------
// Grundtypen
// ---------------------------------------------------------------------------------------------------------

export const ITEM_TYPES = ['part', 'filament'] as const;
export const ItemTypeSchema = z.enum(ITEM_TYPES).meta({
  id: 'ItemType',
  description: '`part` = Bauteil/Kleinteil, `filament` = 3D-Druck-Filament (Einheit immer g)',
});
export type ItemType = z.infer<typeof ItemTypeSchema>;

export const StockLevelSchema = z.enum(['low', 'medium', 'high']).meta({
  id: 'StockLevel',
  description:
    'Geschätzter Bestand für Teile, die nicht gezählt werden (UI: Wenig / Mittel / Viel). ' +
    '`low` gilt als „bald leer“. `null` = gezählt, dann gilt `quantity`.',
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
      'Flaches Objekt. Keys deutsch, snake_case, ohne Umlaute, Einheit als Suffix (z. B. `laenge_mm`).',
    example: { gewinde: 'M3', laenge_mm: 10, material: 'Edelstahl A2' },
  });
export type Attributes = z.infer<typeof AttributesSchema>;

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
  'Kaufpreis in Euro. Bauteil: je Einheit (`unit`). Filament: die ganze Spule, Bezug ist `nenngewicht_g`. ' +
  '`null` = unbekannt.';
const priceField = z
  .number()
  .min(0, { error: msg('not_negative') })
  .max(PRICE_MAX, { error: msg('price_too_high') })
  .nullable();

// ---------------------------------------------------------------------------------------------------------
// Lagerorte
// ---------------------------------------------------------------------------------------------------------

export const LocationSchema = z
  .object({
    id: IdSchema,
    name: z.string(),
    parent_id: IdSchema.nullable(),
    notes: z.string().nullable(),
    created_at: TimestampSchema,
    path: z.string().meta({ example: 'Werkstattregal › Sortimentskasten Schrauben' }),
    depth: z.number().int().min(0),
    item_count: z.number().int().min(0).meta({ description: 'Teile direkt an diesem Ort' }),
    child_count: z.number().int().min(0).meta({ description: 'Direkte Unterorte' }),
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
  .meta({ id: 'LocationCreate', example: { name: 'Kiste Elektronik', parent_id: 1 } });
export type LocationCreate = z.infer<typeof LocationCreateSchema>;

export const LocationPatchSchema = z
  .object(locationFields)
  .partial()
  .meta({ id: 'LocationPatch', example: { parent_id: null } });
export type LocationPatch = z.infer<typeof LocationPatchSchema>;

// ---------------------------------------------------------------------------------------------------------
// Teile
// ---------------------------------------------------------------------------------------------------------

export const ItemSchema = z
  .object({
    id: IdSchema,
    item_type: ItemTypeSchema,
    name: z.string(),
    category: z.string(),
    location_id: IdSchema.nullable(),
    quantity: z
      .number()
      .meta({ description: 'Bei Filament: Netto-Restgewicht in g. Bei geschätztem Bestand ohne Bedeutung.' }),
    min_quantity: z.number().nullable(),
    stock_level: StockLevelSchema.nullable(),
    unit: z.string(),
    price: z.number().nullable().meta({ description: PRICE_DESCRIPTION, example: 0.12 }),
    image_key: z.string().nullable(),
    notes: z.string().nullable(),
    attributes: AttributesSchema,
    created_at: TimestampSchema,
    updated_at: TimestampSchema,
    location_path: z.string().nullable().meta({ example: 'Werkstattregal › Sortimentskasten Schrauben' }),
    is_low: z.boolean().meta({
      description:
        'Geschätzt: `stock_level = low`. Gezählt: `min_quantity` gesetzt und `quantity <= min_quantity`.',
    }),
  })
  .meta({ id: 'Item' });
export type Item = z.infer<typeof ItemSchema>;

// Basis ohne Defaults: `.partial()` würde in zod 4 sonst Defaults in PATCH-Requests einsetzen.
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
    description: `${PRICE_DESCRIPTION} Bis 4 Nachkommastellen, wird darauf gerundet.`,
  }),
  notes: notesField,
  attributes: AttributesSchema,
};

export const ItemCreateSchema = z
  .object({
    ...itemFields,
    name: itemFields.name.optional().meta({
      description:
        'Pflicht bei Bauteilen. Bei Filament optional: fehlt er, entsteht er aus `material`, `zusatz` und ' +
        '`farbe_name`, z. B. „PLA Basic Weiß“.',
    }),
    item_type: itemFields.item_type.default('part'),
    category: itemFields.category.default('Sonstiges'),
    location_id: itemFields.location_id.optional(),
    quantity: itemFields.quantity.default(0),
    min_quantity: itemFields.min_quantity.optional(),
    stock_level: itemFields.stock_level.optional(),
    unit: itemFields.unit.optional().meta({
      description: 'Standard: Einheit der Kategorie bzw. `Stk`. Bei Filament immer `g`.',
    }),
    price: itemFields.price.optional(),
    notes: itemFields.notes.optional(),
    attributes: itemFields.attributes.default({}),
  })
  .meta({
    id: 'ItemCreate',
    example: {
      name: 'Mutter M3',
      category: 'Muttern',
      location_id: 2,
      quantity: 100,
      min_quantity: 20,
      price: 0.04,
      attributes: { gewinde: 'M3', form: 'Sechskant', material: 'Edelstahl A2' },
    },
  });
export type ItemCreate = z.infer<typeof ItemCreateSchema>;
export type ItemCreateInput = z.input<typeof ItemCreateSchema>;

export const ItemPatchSchema = z
  .object(itemFields)
  .partial()
  .meta({
    id: 'ItemPatch',
    description: '`attributes` wird komplett ersetzt. Mengen besser über `adjust`/`weigh` ändern.',
    example: { name: 'Zylinderkopfschraube M3×12', attributes: { gewinde: 'M3', laenge_mm: 12 } },
  });
export type ItemPatch = z.infer<typeof ItemPatchSchema>;

export const AdjustSchema = z
  .object({
    delta: z.number().min(-1e9).max(1e9).meta({ description: 'Positiv = Zugang, negativ = Entnahme' }),
  })
  .meta({ id: 'Adjust', example: { delta: -5 } });
export type Adjust = z.infer<typeof AdjustSchema>;

export const WeighSchema = z
  .object({
    bruttogewicht_g: z
      .number()
      .min(0, { error: msg('weight_not_negative') })
      .max(100_000)
      .meta({ description: 'Spule inklusive Filament, in g' }),
  })
  .meta({ id: 'Weigh', example: { bruttogewicht_g: 812 } });
export type Weigh = z.infer<typeof WeighSchema>;

export const ItemListQuerySchema = z.object({
  q: z.string().max(200).optional().meta({
    description: 'Suchbegriffe; jedes Wort muss vorkommen (Name, Kategorie, Notizen, Ort, Attributwerte)',
  }),
  type: ItemTypeSchema.optional(),
  category: z.string().max(100).optional(),
  location_id: z.coerce
    .number()
    .int()
    .positive()
    .optional()
    .meta({ description: 'Nur direkt an diesem Ort' }),
  low: z.enum(['1', '0', 'true', 'false']).optional().meta({ description: '`1` = nur „bald leer“' }),
});
export type ItemListQuery = z.infer<typeof ItemListQuerySchema>;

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
// Kategorien
// ---------------------------------------------------------------------------------------------------------

export const FieldKindSchema = z.enum(['text', 'number', 'select', 'color']).meta({
  id: 'FieldKind',
  description: '`select` = Text mit Vorschlägen aus `options`; freie Eingabe bleibt möglich',
});
export type FieldKind = z.infer<typeof FieldKindSchema>;

export const FieldDefSchema = z
  .object({
    key: z
      .string()
      .max(64)
      .regex(ATTRIBUTE_KEY_PATTERN, { error: msg('field_key_pattern') })
      .meta({ description: 'Attribut-Key, z. B. `laenge_mm`' }),
    label: z
      .string()
      .trim()
      .min(1, { error: msg('label_empty') })
      .max(60),
    kind: FieldKindSchema,
    unit: z.string().trim().min(1).max(20).optional().meta({ description: 'Nur bei `number`' }),
    options: z
      .array(z.string().trim().min(1).max(100))
      .max(100)
      .optional()
      .meta({ description: 'Nur bei `select`' }),
    default: AttributeValueSchema.optional().meta({ description: 'Vorbelegung neuer Teile' }),
  })
  .meta({ id: 'FieldDef' });
export type FieldDef = z.infer<typeof FieldDefSchema>;

export const CategorySchema = z
  .object({
    id: IdSchema,
    name: z.string(),
    item_type: ItemTypeSchema.meta({ description: 'Für welche Art von Teilen die Kategorie gedacht ist' }),
    unit: z.string().meta({ description: 'Standard-Einheit neuer Teile (Filament: immer `g`)' }),
    estimate: z.boolean().meta({ description: 'Neue Teile standardmäßig schätzen statt zählen' }),
    fields: z.array(FieldDefSchema).meta({
      description:
        'Felder im Formular, in dieser Reihenfolge. Filament-Kategorien haben zusätzlich immer ' +
        '`nenngewicht_g`, `leergewicht_g` und `bruttogewicht_g`.',
    }),
    summary: z.array(z.string()).meta({ description: 'Attribut-Keys für die Chips auf der Card (max. 4)' }),
    item_count: z.number().int().min(0).meta({ description: 'Teile in dieser Kategorie' }),
    created_at: TimestampSchema,
    updated_at: TimestampSchema,
  })
  .meta({ id: 'Category' });
export type Category = z.infer<typeof CategorySchema>;

/** Was Formular und Anzeige von einer Kategorie brauchen. */
export type CategoryTemplate = Pick<
  Category,
  'name' | 'item_type' | 'unit' | 'estimate' | 'fields' | 'summary'
>;

// Basis ohne Defaults (siehe itemFields).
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
};

export const CategoryCreateSchema = z
  .object({
    name: categoryFields.name,
    item_type: ItemTypeSchema.default('part'),
    unit: categoryFields.unit.optional().meta({ description: 'Standard: `Stk`, bei Filament immer `g`' }),
    estimate: categoryFields.estimate.default(false),
    fields: categoryFields.fields.default([]),
    summary: categoryFields.summary.default([]),
  })
  .meta({
    id: 'CategoryCreate',
    example: {
      name: 'Kabel',
      unit: 'm',
      fields: [
        { key: 'querschnitt_mm2', label: 'Querschnitt', kind: 'number', unit: 'mm²' },
        { key: 'farbe', label: 'Farbe', kind: 'select', options: ['Rot', 'Schwarz'] },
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
      '`fields` und `summary` werden komplett ersetzt. Umbenennen ändert die Kategorie aller betroffenen ' +
      'Teile. Die Art (`item_type`) ist fest.',
    example: { name: 'Zylinderschrauben' },
  });
export type CategoryPatch = z.infer<typeof CategoryPatchSchema>;

export const CategoryListSchema = z
  .object({ categories: z.array(CategorySchema) })
  .meta({ id: 'CategoryList' });

// ---------------------------------------------------------------------------------------------------------
// Export and import (restore from backup), switch-over from the old inventory-app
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
      'AUTOINCREMENT-Zähler je Tabelle: die höchste je vergebene ID (auch gelöschter Zeilen). Neue Zeilen ' +
      'bekommen eine höhere, damit gedruckte QR-Etiketten nie auf ein anderes Teil zeigen.',
  });
export type InventorySequences = z.infer<typeof InventorySequencesSchema>;

export const InventoryExportSchema = z
  .object({
    locations: z.array(LocationSchema),
    categories: z.array(CategorySchema),
    items: z.array(ItemSchema),
    sequences: InventorySequencesSchema,
  })
  .meta({
    id: 'InventoryExport',
    description: 'Alle Lagerorte, Kategorien und Teile. Fotos sind nicht enthalten, sie liegen in R2.',
  });
export type InventoryExport = z.infer<typeof InventoryExportSchema>;

// The import reads only what is stored: derived fields of an export (`path`, `depth`, counts, `location_path`,
// `is_low`) are unknown keys here and dropped. It checks what the tables themselves require and nothing more, so
// that every row the old database accepted comes over unchanged (no trimming, no length limits). Two exceptions: an
// item needs a category name, because the import creates the category if the file does not have it. And a photo
// key must be one the app itself hands out (`items/{id}/{uuid}.webp`): deleting an item deletes that object from
// the bucket, so no other key may get in through a file.
/** As the CHECK `length(trim(name)) > 0` of the tables: SQLite's trim() removes spaces only. */
const nonBlank = (key: InventoryValidationKey) =>
  z.string().refine((value) => /[^ ]/.test(value), { error: msg(key) });
const storedTimestamp = z.string();
const storedAmount = z.number().min(0, { error: msg('not_negative') });

const ImportLocationSchema = z.object({
  id: storedId,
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
    created_at: storedTimestamp,
    updated_at: storedTimestamp,
  })
  .refine((c) => c.item_type !== 'filament' || (c.unit === 'g' && !c.estimate), {
    error: msg('filament_category'),
    path: ['unit'],
  });
export type ImportCategory = z.infer<typeof ImportCategorySchema>;

const ImportItemSchema = z
  .object({
    id: storedId,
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
      'Optional: Zähler aus dem Export. Gilt je Tabelle, wenn er höher ist als die höchste importierte ID + 1000.',
  }),
});
export type InventoryImportData = z.infer<typeof ImportDataSchema>;

export const InventoryImportSchema = z
  .object({
    ...ImportDataSchema.partial().shape,
    inventory: ImportDataSchema.optional().meta({
      description: 'Inventar-Teil eines Exports dieser App (`GET /api/admin/export`)',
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
      'Entweder der Export der früheren Inventar-App (`locations`, `categories`, `items` auf oberster Ebene) oder ' +
      'ein Export dieser App (`inventory` mit denselben drei Listen). Abgeleitete Felder (`path`, `depth`, ' +
      '`item_count`, `child_count`, `location_path`, `is_low`) und alles andere in der Datei werden ignoriert.',
  });
export type InventoryImport = z.infer<typeof InventoryImportSchema>;

export const InventoryImportQuerySchema = z.object({
  replace: z.enum(['1', '0', 'true', 'false']).optional().meta({
    description: '`true` = vorhandene Lagerorte, Kategorien und Teile ausdrücklich ersetzen',
  }),
});

const countField = z.number().int().min(0);

export const InventoryCountsSchema = z
  .object({ locations: countField, categories: countField, items: countField })
  .meta({ id: 'InventoryCounts' });
export type InventoryCounts = z.infer<typeof InventoryCountsSchema>;

export const InventoryImportResultSchema = z
  .object({
    imported: InventoryCountsSchema.meta({ description: 'Zeilen aus der Datei' }),
    added_categories: z.array(z.string()).meta({
      description:
        'Zusätzlich angelegt: „Filament“ und „Sonstiges“, falls sie fehlten, und Kategorien, die Teile nennen, ' +
        'die Datei aber nicht enthält',
    }),
    replaced: InventoryCountsSchema.meta({ description: 'Zeilen, die vorher da waren und ersetzt wurden' }),
    sequences: InventorySequencesSchema,
  })
  .meta({ id: 'InventoryImportResult' });
export type InventoryImportResult = z.infer<typeof InventoryImportResultSchema>;

export const InventoryStatusSchema = z
  .object({
    source: z.enum(['local', 'remote']).meta({
      description:
        'Woher Filamentauswahl, Spulenfotos und Abzug kommen: `local` = eigene Tabellen, `remote` = die frühere ' +
        'Inventar-App (nur solange `INVENTORY_URL` gesetzt und `migrated` nicht gesetzt ist)',
    }),
    migrated: z.boolean().meta({ description: 'Schalter `inventory_migrated`; ein Import setzt ihn' }),
    migrated_at: TimestampSchema.nullable(),
    remote_configured: z.boolean().meta({ description: '`INVENTORY_URL` ist gesetzt' }),
    counts: InventoryCountsSchema,
    sequences: InventorySequencesSchema,
    public_base_url: z
      .string()
      .nullable()
      .meta({ description: 'Basis-URL für QR-Etiketten (`PUBLIC_BASE_URL`), `null` = Origin der App' }),
  })
  .meta({ id: 'InventoryStatus' });
export type InventoryStatus = z.infer<typeof InventoryStatusSchema>;

export const InventoryStatusPatchSchema = z
  .object({
    migrated: z.boolean().meta({
      description:
        '`false` = wieder die frühere Inventar-App lesen (Weg zurück), `true` = die eigenen Tabellen nutzen',
    }),
  })
  .meta({ id: 'InventoryStatusPatch', example: { migrated: false } });
