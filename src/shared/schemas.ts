// Einzige Quelle für Validierung, Typen und OpenAPI (über `.meta({ id })`). Nur reines zod, kein Hono.
import { z } from 'zod';
import de from 'zod/v4/locales/de.js';

// Fehlermeldungen von zod auf Deutsch (gilt global für Client und Worker).
z.config(de());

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
export const MAX_ATTRIBUTES = 50;

export const AttributeValueSchema = z.union([z.string().max(500), z.number(), z.boolean()], {
  error: 'Attributwerte müssen Text, Zahl oder true/false sein',
});
export type AttributeValue = z.infer<typeof AttributeValueSchema>;

export const AttributesSchema = z
  .record(z.string().max(64).regex(ATTRIBUTE_KEY_PATTERN), AttributeValueSchema, {
    error: (issue) =>
      issue.code === 'invalid_key'
        ? `Ungültiger Attribut-Schlüssel „${String(issue.path?.at(-1) ?? '')}“: nur a–z, 0–9 und _, Beginn mit Buchstabe`
        : undefined,
  })
  .refine((attrs) => Object.keys(attrs).length <= MAX_ATTRIBUTES, {
    error: `Höchstens ${MAX_ATTRIBUTES} Attribute pro Teil`,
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
  .min(1, { error: 'Name darf nicht leer sein' })
  .max(200, { error: 'Name ist zu lang (max. 200 Zeichen)' });
const notesField = z.string().max(5000).nullable();
const amountField = z.number().min(0, { error: 'Darf nicht negativ sein' }).max(1e9);

export const ErrorCodeSchema = z.enum([
  'not_found',
  'validation_error',
  'conflict',
  'unauthorized',
  'rate_limited',
  'internal',
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ErrorResponseSchema = z
  .object({
    error: z.object({
      code: ErrorCodeSchema,
      message: z.string().meta({ description: 'Deutsche, für Menschen lesbare Meldung' }),
      details: z
        .array(z.object({ path: z.string(), message: z.string() }))
        .optional()
        .meta({ description: 'Nur bei `validation_error`: betroffene Felder' }),
    }),
  })
  .meta({ id: 'Error' });
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;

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
  category: z.string().trim().min(1, { error: 'Kategorie darf nicht leer sein' }).max(100),
  location_id: IdSchema.nullable(),
  quantity: amountField,
  min_quantity: amountField.nullable(),
  stock_level: StockLevelSchema.nullable(),
  unit: z.string().trim().min(1).max(20),
  notes: notesField,
  attributes: AttributesSchema,
};

export const ItemCreateSchema = z
  .object({
    ...itemFields,
    item_type: itemFields.item_type.default('part'),
    category: itemFields.category.default('Sonstiges'),
    location_id: itemFields.location_id.optional(),
    quantity: itemFields.quantity.default(0),
    min_quantity: itemFields.min_quantity.optional(),
    stock_level: itemFields.stock_level.optional(),
    unit: itemFields.unit.optional().meta({
      description: 'Standard: Einheit der Kategorie-Vorlage bzw. `Stk`. Bei Filament immer `g`.',
    }),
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
      .min(0, { error: 'Gewicht darf nicht negativ sein' })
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

export const FieldKindSchema = z.enum(['text', 'number', 'select', 'color']);

export const FieldDefSchema = z
  .object({
    key: z.string().regex(ATTRIBUTE_KEY_PATTERN),
    label: z.string(),
    kind: FieldKindSchema,
    unit: z.string().optional(),
    options: z.array(z.string()).optional(),
    default: AttributeValueSchema.optional(),
  })
  .meta({ id: 'FieldDef' });
export type FieldDef = z.infer<typeof FieldDefSchema>;

export const CategoryTemplateSchema = z
  .object({
    name: z.string(),
    item_type: ItemTypeSchema,
    unit: z.string(),
    estimate: z.boolean().optional().meta({ description: 'Neue Teile standardmäßig schätzen statt zählen' }),
    fields: z.array(FieldDefSchema),
    summary: z.array(z.string()).meta({ description: 'Attribut-Keys für die Chips auf der Card' }),
  })
  .meta({ id: 'CategoryTemplate' });
export type CategoryTemplate = z.infer<typeof CategoryTemplateSchema>;

export const CategoriesResponseSchema = z
  .object({
    templates: z.array(CategoryTemplateSchema),
    categories: z
      .array(z.object({ name: z.string(), count: z.number().int().min(0) }))
      .meta({ description: 'In der DB verwendete Kategorien mit Anzahl Teile' }),
  })
  .meta({ id: 'Categories' });
export type CategoriesResponse = z.infer<typeof CategoriesResponseSchema>;

// ---------------------------------------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------------------------------------

export const ExportSchema = z
  .object({
    exported_at: TimestampSchema,
    locations: z.array(LocationSchema),
    items: z.array(ItemSchema),
  })
  .meta({ id: 'Export' });
export type Export = z.infer<typeof ExportSchema>;
