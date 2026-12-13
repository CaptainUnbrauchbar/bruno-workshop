// Einzige Quelle für Validierung, Typen und OpenAPI (über `.meta({ id })`). Nur reines zod, kein Hono.
import { z } from 'zod';
import { MAX_CATEGORY_FIELDS, MAX_SUMMARY_KEYS } from './categories';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from './password';
import type { ValidationKey } from './i18n/api/en';
import { LANGUAGES } from './i18n/core';
import { CATEGORY_NAME_MAX_LENGTH, MAX_ATTRIBUTES, NAME_MAX_LENGTH, TOKEN_NAME_MAX_LENGTH } from './limits';
import { PRICE_MAX } from './price';

export { MAX_ATTRIBUTES, NAME_MAX_LENGTH } from './limits';

// Eigene Meldungen sind Schlüssel aus dem API-Wörterbuch (i18n/api), übersetzt wird je Anfrage im Worker
// (zodToAppError). zods eigene Meldungen stellt der Worker auf die Standardsprache ein.
const msg = (key: ValidationKey) => key;

// ---------------------------------------------------------------------------------------------------------
// Grundtypen
// ---------------------------------------------------------------------------------------------------------

export const ITEM_TYPES = ['part', 'filament'] as const;
export const ItemTypeSchema = z.enum(ITEM_TYPES).meta({
  id: 'ItemType',
  description: '`part` = Bauteil/Kleinteil, `filament` = 3D-Druck-Filament (Einheit immer g)',
});
export type ItemType = z.infer<typeof ItemTypeSchema>;

export const LanguageSchema = z.enum(LANGUAGES).meta({
  id: 'Language',
  description: 'Sprache der Oberfläche und der Meldungen: `en` (English), `de` (Deutsch)',
});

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

export const ErrorCodeSchema = z.enum([
  'not_found',
  'validation_error',
  'conflict',
  'unauthorized',
  'forbidden',
  'rate_limited',
  'not_configured',
  'internal',
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ErrorResponseSchema = z
  .object({
    error: z.object({
      code: ErrorCodeSchema,
      message: z.string().meta({
        description:
          'Für Menschen lesbare Meldung in der Sprache der Anfrage (`Accept-Language`, sonst Standard der Instanz)',
      }),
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
// Export
// ---------------------------------------------------------------------------------------------------------

export const ExportSchema = z
  .object({
    exported_at: TimestampSchema,
    locations: z.array(LocationSchema),
    categories: z.array(CategorySchema),
    items: z.array(ItemSchema),
  })
  .meta({ id: 'Export' });
export type Export = z.infer<typeof ExportSchema>;

export const BackupSchema = z
  .object({
    name: z.string().meta({ example: 'inventar-2026-12-13T03-00-00Z.json' }),
    size: z.number().int().min(0).meta({ description: 'Größe in Bytes' }),
    created_at: TimestampSchema,
  })
  .meta({ id: 'Backup', description: 'Gespeichertes Backup (Inhalt wie `GET /api/export`) in R2' });
export type Backup = z.infer<typeof BackupSchema>;

export const BackupListSchema = z
  .object({ backups: z.array(BackupSchema).meta({ description: 'Neueste zuerst' }) })
  .meta({ id: 'BackupList' });

// ---------------------------------------------------------------------------------------------------------
// Anmeldung
// ---------------------------------------------------------------------------------------------------------

export const LoginSchema = z
  .object({
    password: z
      .string()
      .min(1, { error: msg('password_required') })
      .max(PASSWORD_MAX_LENGTH)
      .meta({ description: 'Das in der App gesetzte Passwort, sonst der Wert von `APP_PASSWORD`' }),
  })
  .meta({ id: 'Login', example: { password: '1234' } });
export type Login = z.infer<typeof LoginSchema>;

export const PasswordChangeSchema = z
  .object({
    current_password: z
      .string()
      .min(1, { error: msg('current_password_required') })
      .max(PASSWORD_MAX_LENGTH),
    new_password: z
      .string()
      .min(PASSWORD_MIN_LENGTH, {
        error: msg('new_password_too_short'),
      })
      .max(PASSWORD_MAX_LENGTH, {
        error: msg('new_password_too_long'),
      }),
  })
  .meta({
    id: 'PasswordChange',
    example: { current_password: '12345678', new_password: 'vier-zufaellige-woerter-reichen' },
  });
export type PasswordChange = z.infer<typeof PasswordChangeSchema>;

export const AuthStatusSchema = z
  .object({
    authenticated: z
      .boolean()
      .meta({ description: 'Session-Cookie oder Bearer-Token gültig (oder Anmeldung abgeschaltet)' }),
    auth_required: z.boolean().meta({ description: '`false` nur lokal mit `AUTH_DISABLED=true`' }),
    password_configured: z.boolean().meta({
      description:
        '`false`: `APP_PASSWORD` oder `SESSION_SECRET` fehlt (oder das Secret ist zu kurz), die API ' +
        'verweigert den Zugriff',
    }),
    public_base_url: z
      .string()
      .nullable()
      .meta({ description: 'Basis-URL für QR-Etiketten (`PUBLIC_BASE_URL`), `null` = Origin der App' }),
    language: LanguageSchema.nullable().meta({
      description: 'Im Konto gewählte Sprache; `null` = Standard der Instanz (oder nicht angemeldet)',
    }),
    default_language: LanguageSchema.meta({ description: 'Standardsprache der Instanz (app.config.ts)' }),
  })
  .meta({ id: 'AuthStatus' });
export type AuthStatus = z.infer<typeof AuthStatusSchema>;

export const AccountPatchSchema = z
  .object({
    language: LanguageSchema.nullable().meta({
      description: 'Sprache des Kontos; `null` = zurück zum Standard der Instanz',
    }),
  })
  .meta({ id: 'AccountPatch', example: { language: 'de' } });
export type AccountPatch = z.infer<typeof AccountPatchSchema>;

// ---------------------------------------------------------------------------------------------------------
// API-Tokens für Skripte und KI-Agenten
// ---------------------------------------------------------------------------------------------------------

export const ApiTokenSchema = z
  .object({
    id: IdSchema,
    name: z.string(),
    prefix: z.string().meta({ description: 'Anfang des Tokens zum Wiedererkennen', example: 'inv_3fA9x' }),
    created_at: TimestampSchema,
    last_used_at: TimestampSchema.nullable().meta({ description: 'Höchstens stündlich aktualisiert' }),
  })
  .meta({ id: 'ApiToken' });
export type ApiToken = z.infer<typeof ApiTokenSchema>;

export const ApiTokenListSchema = z.object({ tokens: z.array(ApiTokenSchema) }).meta({ id: 'ApiTokenList' });

export const ApiTokenCreateSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, { error: msg('token_name_required') })
      .max(TOKEN_NAME_MAX_LENGTH, { error: msg('token_name_too_long') }),
  })
  .meta({ id: 'ApiTokenCreate', example: { name: 'Claude' } });

export const ApiTokenCreatedSchema = ApiTokenSchema.extend({
  token: z.string().meta({ description: 'Nur jetzt sichtbar, danach nicht mehr abrufbar' }),
}).meta({ id: 'ApiTokenCreated' });
export type ApiTokenCreated = z.infer<typeof ApiTokenCreatedSchema>;
