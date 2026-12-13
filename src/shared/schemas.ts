// Einzige Quelle für Validierung, Typen und OpenAPI (über `.meta({ id })`). Nur reines zod, kein Hono.
// Eigene Meldungen stehen als Schlüssel (`msg('title_empty')`); der Worker übersetzt sie in die Sprache der Anfrage
// (src/shared/i18n/api/). Die eingebauten Meldungen von zod kommen in der Standardsprache (z.config im Worker).
import { z } from 'zod';
import type { ValidationKey } from './i18n/api';
import { LANGUAGES } from './i18n/core';
import { InventoryExportSchema } from './inventory/schemas';
import {
  ADMIN_PIN_MIN,
  COLOR_MODES,
  FILE_KINDS,
  JOB_STATUSES,
  MAX_COMMENT_LENGTH,
  MAX_LINKS,
  MAX_QUANTITY,
  PIN_MAX,
  PIN_MIN,
  PRINTERS,
  USER_NAME_MAX,
} from './jobs';

/** Eigene Fehlermeldung als Schlüssel des Wörterbuchs. */
const msg = (key: ValidationKey) => ({ error: key });

// ---------------------------------------------------------------------------------------------------------
// Grundtypen
// ---------------------------------------------------------------------------------------------------------

const IdSchema = z.number().int().positive();
const TimestampSchema = z.string().meta({ description: 'ISO-8601 UTC', example: '2026-12-12T14:03:00Z' });

export const ErrorCodeSchema = z.enum([
  'not_found',
  'validation_error',
  'conflict',
  'unauthorized',
  'forbidden',
  'rate_limited',
  'inventory_unavailable',
  'internal',
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ErrorResponseSchema = z
  .object({
    error: z.object({
      code: ErrorCodeSchema,
      message: z.string().meta({
        description:
          'Für Menschen lesbare Meldung in der Sprache aus `Accept-Language`, sonst der Standardsprache',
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
// Nutzer und Anmeldung
// ---------------------------------------------------------------------------------------------------------

export const RoleSchema = z.enum(['admin', 'user']).meta({
  id: 'Role',
  description: '`admin` sieht und verwaltet alle Aufträge und Nutzer, `user` nur die eigenen Aufträge',
});
export type Role = z.infer<typeof RoleSchema>;

const userNameField = z.string().trim().min(1, msg('name_empty')).max(USER_NAME_MAX, msg('name_too_long'));

export const PinSchema = z
  .string()
  .min(PIN_MIN, msg('pin_too_short'))
  .max(PIN_MAX, msg('pin_too_long'))
  .regex(/^\S+$/, msg('pin_whitespace'))
  .meta({
    description:
      `${PIN_MIN}–${PIN_MAX} Zeichen ohne Leerzeichen, empfohlen 6 Ziffern. Für Admins mindestens ` +
      `${ADMIN_PIN_MIN} Zeichen (PIN oder Passwort).`,
  });

export const SessionUserSchema = z
  .object({ id: IdSchema, name: z.string(), role: RoleSchema })
  .meta({ id: 'SessionUser' });
export type SessionUser = z.infer<typeof SessionUserSchema>;

export const UserSchema = z
  .object({
    id: IdSchema,
    name: z.string(),
    role: RoleSchema,
    active: z.boolean().meta({ description: 'Deaktivierte Nutzer können sich nicht anmelden' }),
    created_at: TimestampSchema,
    updated_at: TimestampSchema,
    last_login_at: TimestampSchema.nullable(),
    job_count: z.number().int().min(0).meta({ description: 'Alle Aufträge der Person' }),
    open_job_count: z.number().int().min(0).meta({ description: 'Wartend, im Druck oder abholbereit' }),
  })
  .meta({ id: 'User' });
export type User = z.infer<typeof UserSchema>;

export const UserListSchema = z.object({ users: z.array(UserSchema) }).meta({ id: 'UserList' });
export type UserList = z.infer<typeof UserListSchema>;

export const UserCreateSchema = z
  .object({ name: userNameField, pin: PinSchema, role: RoleSchema.default('user') })
  .meta({ id: 'UserCreate', example: { name: 'Max', pin: '482913' } });
export type UserCreate = z.infer<typeof UserCreateSchema>;
export type UserCreateInput = z.input<typeof UserCreateSchema>;

export const UserPatchSchema = z
  .object({ name: userNameField, pin: PinSchema, role: RoleSchema, active: z.boolean() })
  .partial()
  .meta({
    id: 'UserPatch',
    description: 'Neue PIN, Deaktivieren oder Rollenwechsel meldet alle Geräte der Person ab.',
    example: { pin: '271828' },
  });
export type UserPatch = z.infer<typeof UserPatchSchema>;

export const LoginSchema = z
  .object({
    name: z.string().trim().min(1, msg('login_name_required')).max(100),
    pin: z.string().min(1, msg('login_pin_required')).max(100),
  })
  .meta({ id: 'Login', example: { name: 'Max', pin: '482913' } });
export type Login = z.infer<typeof LoginSchema>;

export const PinChangeSchema = z
  .object({
    current_pin: z.string().min(1, msg('current_pin_required')).max(100),
    new_pin: PinSchema,
  })
  .meta({ id: 'PinChange', example: { current_pin: '482913', new_pin: '161803' } });
export type PinChange = z.infer<typeof PinChangeSchema>;

export const LanguageSchema = z.enum(LANGUAGES, msg('language_invalid')).meta({
  id: 'Language',
  description: '`en` = English, `de` = Deutsch',
});

export const AuthStatusSchema = z
  .object({
    authenticated: z.boolean(),
    user: SessionUserSchema.nullable(),
    setup_required: z.boolean().meta({
      description: '`true`: Es gibt noch keinen Nutzer (Ersteinrichtung per `npm run user:create`)',
    }),
    language: LanguageSchema.nullable().meta({
      description: 'Im Konto gewählte Sprache; `null` = Standard der Instanz (auch ohne Anmeldung)',
    }),
    default_language: LanguageSchema.meta({ description: 'Standardsprache der Instanz (app.config.ts)' }),
  })
  .meta({ id: 'AuthStatus' });
export type AuthStatus = z.infer<typeof AuthStatusSchema>;

export const AccountPatchSchema = z
  .object({
    language: LanguageSchema.nullable().meta({
      description: '`null` = wieder den Standard der Instanz nutzen',
    }),
  })
  .meta({ id: 'AccountPatch', example: { language: 'de' } });
export type AccountPatch = z.infer<typeof AccountPatchSchema>;

// ---------------------------------------------------------------------------------------------------------
// Aufträge
// ---------------------------------------------------------------------------------------------------------

export const PrinterSchema = z.enum(PRINTERS).meta({
  id: 'Printer',
  description:
    '`3d` = 3D-Drucker, `paper` = normaler (Papier-)Drucker. Jeder Drucker hat eine eigene Warteschlange.',
});

export const JobStatusSchema = z.enum(JOB_STATUSES).meta({
  id: 'JobStatus',
  description:
    '`queued` wartet, `printing` wird gedruckt, `done` abholbereit, `picked_up` abgeholt, `rejected` abgelehnt',
});

export const FileKindSchema = z.enum(FILE_KINDS).meta({
  id: 'FileKind',
  description: '`model` = STL/3MF/OBJ/STEP, `image` = Foto (WebP/JPEG), `document` = PDF',
});

export const ColorModeSchema = z.enum(COLOR_MODES).meta({ id: 'ColorMode' });

export const LinkSchema = z
  .object({
    url: z.url({ protocol: /^https?$/, ...msg('link_protocol') }).max(2000, msg('link_too_long')),
    label: z.string().trim().max(100).nullable(),
  })
  .meta({ id: 'Link', example: { url: 'https://www.printables.com/model/12345', label: 'Vorlage' } });
export type Link = z.infer<typeof LinkSchema>;

export const JobFileSchema = z
  .object({
    id: IdSchema,
    job_id: IdSchema,
    kind: FileKindSchema,
    filename: z.string(),
    content_type: z.string(),
    size: z.number().int().min(0).meta({ description: 'Bytes' }),
    created_at: TimestampSchema,
    url: z.string().meta({ example: '/api/files/3/halterung.stl' }),
    volume_cm3: z
      .number()
      .nullable()
      .meta({ description: 'Nur Modelle: Volumen (massiv) in cm³, im Browser berechnet' }),
    size_mm: z
      .tuple([z.number(), z.number(), z.number()])
      .nullable()
      .meta({ description: 'Nur Modelle: Abmessungen X × Y × Z in mm', example: [42, 18, 12.5] }),
    deleted_at: TimestampSchema.nullable().meta({
      description:
        'Gelöscht (Aufbewahrungsfrist abgelaufen oder von Hand); die Datei ist dann nicht mehr abrufbar',
    }),
  })
  .meta({ id: 'JobFile' });
export type JobFile = z.infer<typeof JobFileSchema>;

const DateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, msg('date_format'))
  .refine((value) => !Number.isNaN(Date.parse(value)), msg('date_invalid'))
  .meta({ example: '2026-12-20' });

const HexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, msg('color_hex_format'))
  .meta({ example: '#1A1A1A' });

export const JobSchema = z
  .object({
    id: IdSchema,
    user_id: IdSchema,
    user_name: z.string(),
    printer: PrinterSchema,
    status: JobStatusSchema,
    title: z.string(),
    description: z.string(),
    links: z.array(LinkSchema),
    quantity: z.number().int().min(1),
    material: z.string().nullable().meta({ description: 'Nur 3D: Wunschmaterial' }),
    color: z.string().nullable().meta({ description: 'Nur 3D: Wunschfarbe' }),
    color_hex: z.string().nullable().meta({ description: 'Nur 3D: Farbwert der gewählten Spule' }),
    spool_id: IdSchema.nullable().meta({
      description: 'Nur 3D: gewählte bzw. verbrauchte Spule (Teile-ID im Inventar)',
    }),
    filament_used_g: z.number().nullable().meta({ description: 'Verbrauch beim Fertigmelden in g' }),
    filament_cost_eur: z.number().nullable().meta({ description: 'Filamentkosten beim Fertigmelden in €' }),
    filament_deducted: z.boolean().meta({ description: 'Verbrauch wurde vom Inventar abgezogen' }),
    paper_size: z.string().nullable().meta({ description: 'Nur Papier: Format' }),
    color_mode: ColorModeSchema.nullable().meta({ description: 'Nur Papier' }),
    duplex: z.boolean().nullable().meta({ description: 'Nur Papier: beidseitig' }),
    needed_by: z.string().nullable().meta({ description: 'Wunschtermin (Datum)', example: '2026-12-20' }),
    queue_position: z
      .number()
      .int()
      .min(1)
      .nullable()
      .meta({ description: 'Platz in der Warteschlange des Druckers (1 = als Nächstes). Nur bei `queued`.' }),
    via_api: z.boolean().meta({
      description:
        'Über ein API-Token eingereicht: nachrangig, neue Aufträge aus der App reihen sich davor ein',
    }),
    files: z.array(JobFileSchema),
    comment_count: z.number().int().min(0).meta({ description: 'Nachrichten im Verlauf' }),
    unread_count: z
      .number()
      .int()
      .min(0)
      .meta({ description: 'Ungelesene Nachrichten anderer für die angemeldete Person' }),
    last_activity_at: TimestampSchema.meta({ description: 'Letzte Nachricht oder Änderung' }),
    created_at: TimestampSchema,
    updated_at: TimestampSchema,
    status_changed_at: TimestampSchema,
    started_at: TimestampSchema.nullable(),
    finished_at: TimestampSchema.nullable(),
  })
  .meta({ id: 'Job' });
export type Job = z.infer<typeof JobSchema>;

export const QueueStatsSchema = z.object({
  waiting: z.number().int().min(0),
  printing: z.number().int().min(0),
});
export type QueueStats = z.infer<typeof QueueStatsSchema>;

export const QueueSummarySchema = z
  .object({ '3d': QueueStatsSchema, paper: QueueStatsSchema })
  .meta({ id: 'QueueSummary', description: 'Länge der Warteschlangen (alle Personen)' });
export type QueueSummary = z.infer<typeof QueueSummarySchema>;

export const JobListSchema = z
  .object({ jobs: z.array(JobSchema), queues: QueueSummarySchema })
  .meta({ id: 'JobList' });
export type JobList = z.infer<typeof JobListSchema>;

const shortText = (max: number) => z.string().trim().max(max).nullable();

// Basis ohne Defaults: `.partial()` würde in zod 4 sonst Defaults in PATCH-Requests einsetzen.
const jobFields = {
  printer: PrinterSchema,
  title: z.string().trim().min(1, msg('title_empty')).max(120, msg('title_too_long')),
  description: z.string().trim().min(1, msg('description_empty')).max(5000, msg('description_too_long')),
  links: z.array(LinkSchema).max(MAX_LINKS, msg('links_too_many')),
  quantity: z
    .number()
    .int(msg('quantity_integer'))
    .min(1, msg('quantity_too_small'))
    .max(MAX_QUANTITY, msg('quantity_too_large')),
  material: shortText(50),
  color: shortText(50),
  color_hex: HexColorSchema.nullable(),
  spool_id: IdSchema.nullable(),
  paper_size: shortText(30),
  color_mode: ColorModeSchema.nullable(),
  duplex: z.boolean().nullable(),
  needed_by: DateOnlySchema.nullable(),
};

export const JobCreateSchema = z
  .object({
    ...jobFields,
    links: jobFields.links.default([]),
    quantity: jobFields.quantity.default(1),
    material: jobFields.material.optional(),
    color: jobFields.color.optional(),
    color_hex: jobFields.color_hex.optional(),
    spool_id: jobFields.spool_id.optional(),
    paper_size: jobFields.paper_size.optional(),
    color_mode: jobFields.color_mode.optional(),
    duplex: jobFields.duplex.optional(),
    needed_by: jobFields.needed_by.optional(),
  })
  .meta({
    id: 'JobCreate',
    description: 'Felder des jeweils anderen Druckers werden ignoriert (z. B. `material` bei `paper`).',
    example: {
      printer: '3d',
      title: 'Halterung für Fahrradlicht',
      description: 'Passend für 25-mm-Lenker, siehe Link. Gerne in Schwarz.',
      links: [{ url: 'https://www.printables.com/model/12345', label: null }],
      quantity: 2,
      material: 'PETG',
      color: 'Schwarz',
    },
  });
export type JobCreate = z.infer<typeof JobCreateSchema>;
export type JobCreateInput = z.input<typeof JobCreateSchema>;

export const JobPatchSchema = z
  .object(jobFields)
  .partial()
  .meta({
    id: 'JobPatch',
    description:
      'Nur mitgeschickte Felder ändern sich; `links` wird komplett ersetzt. Ein anderer Drucker reiht den Auftrag ' +
      'in dessen Warteschlange neu ein (API-Aufträge ans Ende, App-Aufträge vor die API-Aufträge).',
    example: { quantity: 3 },
  });
export type JobPatch = z.infer<typeof JobPatchSchema>;

const commentBody = z
  .string()
  .trim()
  .min(1, msg('comment_empty'))
  .max(MAX_COMMENT_LENGTH, msg('comment_too_long'));

export const FilamentUsageSchema = z
  .object({
    spool_id: IdSchema.nullable().meta({ description: 'Spule in der Inventar-App' }),
    grams: z.number().min(0, msg('grams_negative')).max(10_000, msg('grams_too_large')),
    deduct: z.boolean().meta({ description: 'Verbrauch vom Inventar abziehen (braucht `spool_id`)' }),
  })
  .meta({ id: 'FilamentUsage' });
export type FilamentUsage = z.infer<typeof FilamentUsageSchema>;

export const AdminJobPatchSchema = z
  .object({
    status: JobStatusSchema.optional(),
    comment: commentBody.optional().meta({
      description: 'Nachricht zum Statuswechsel, z. B. Grund der Ablehnung oder wo das Teil liegt',
    }),
    filament: FilamentUsageSchema.optional().meta({
      description: 'Nur 3D: Verbrauch erfassen (sinnvoll mit `status: done`)',
    }),
  })
  .meta({
    id: 'AdminJobPatch',
    description:
      'Status setzen (mit optionaler Nachricht) und Filamentverbrauch erfassen. Zurück auf `queued`: aus dem Druck ' +
      'an die Spitze, sonst ans Ende.',
    example: {
      status: 'done',
      comment: 'Liegt im Regal neben der Tür.',
      filament: { spool_id: 7, grams: 23, deduct: true },
    },
  });
export type AdminJobPatch = z.infer<typeof AdminJobPatchSchema>;

export const MOVE_DIRECTIONS = ['top', 'up', 'down', 'bottom'] as const;
export const MoveSchema = z
  .object({ direction: z.enum(MOVE_DIRECTIONS) })
  .meta({ id: 'Move', example: { direction: 'up' } });
export type MoveDirection = (typeof MOVE_DIRECTIONS)[number];

export const AdminJobQuerySchema = z.object({
  status: JobStatusSchema.optional(),
  printer: PrinterSchema.optional(),
  user_id: z.coerce.number().int().positive().optional(),
});
export type AdminJobQuery = z.infer<typeof AdminJobQuerySchema>;

const dimension = z.coerce.number().min(0).max(100_000).optional();

export const UploadQuerySchema = z.object({
  kind: FileKindSchema,
  name: z
    .string()
    .min(1)
    .max(255)
    .meta({ description: 'Ursprünglicher Dateiname inkl. Endung', example: 'halter.stl' }),
  volume_cm3: z.coerce
    .number()
    .min(0)
    .max(1_000_000)
    .optional()
    .meta({ description: 'Nur Modelle: Volumen in cm³ (vom Browser berechnet)' }),
  size_x: dimension.meta({ description: 'Nur Modelle: Breite in mm' }),
  size_y: dimension.meta({ description: 'Nur Modelle: Tiefe in mm' }),
  size_z: dimension.meta({ description: 'Nur Modelle: Höhe in mm' }),
});

// ---------------------------------------------------------------------------------------------------------
// Verlauf (Nachrichten und Statuswechsel)
// ---------------------------------------------------------------------------------------------------------

export const JobEventSchema = z
  .object({
    id: IdSchema,
    job_id: IdSchema,
    user_id: IdSchema.nullable(),
    user_name: z.string().nullable().meta({ description: '`null` = Person gelöscht' }),
    kind: z.enum(['comment', 'status']),
    status: JobStatusSchema.nullable().meta({ description: 'Nur bei `kind: status`: neuer Status' }),
    body: z.string().nullable().meta({ description: 'Nachrichtentext (bei Statuswechseln optional)' }),
    created_at: TimestampSchema,
  })
  .meta({ id: 'JobEvent' });
export type JobEvent = z.infer<typeof JobEventSchema>;

export const JobEventListSchema = z
  .object({ events: z.array(JobEventSchema).meta({ description: 'Älteste zuerst' }) })
  .meta({ id: 'JobEventList' });

export const CommentCreateSchema = z
  .object({ body: commentBody })
  .meta({ id: 'CommentCreate', example: { body: 'Geht auch in Grau?' } });

export const ReadMarkSchema = z
  .object({ last_event_id: z.number().int().min(0) })
  .meta({ id: 'ReadMark', description: 'Bis zu diesem Eintrag gelesen' });

// ---------------------------------------------------------------------------------------------------------
// Filament (aus dem Inventar)
// ---------------------------------------------------------------------------------------------------------

export const SpoolSchema = z
  .object({
    id: IdSchema.meta({ description: 'Teile-ID in der Inventar-App' }),
    name: z.string(),
    material: z.string().nullable(),
    color_name: z.string().nullable(),
    color_hex: z.string().nullable(),
    manufacturer: z.string().nullable(),
    remaining_g: z.number(),
    price_per_kg: z
      .number()
      .nullable()
      .meta({ description: 'Aus Spulenpreis und Nenngewicht, `null` ohne Preis' }),
    image_url: z.string().nullable().meta({
      description: 'Foto der Spule aus der Inventar-App, über diese App ausgeliefert; `null` ohne Foto',
      example: '/api/filaments/7/image/0b8f6c1e-6d1a-4c55-9a7e-2f1d3b4c5a6e.webp',
    }),
  })
  .meta({ id: 'Spool' });
export type Spool = z.infer<typeof SpoolSchema>;

export const FilamentOverviewSchema = z
  .object({
    connected: z.boolean().meta({
      description:
        'Es gibt Filament im Inventar zur Auswahl. `false`: kein Filament im Inventar angelegt (dann bietet die ' +
        'App ihre Grundauswahl an) oder, bis zur Umstellung, die frühere Inventar-App ist nicht erreichbar',
    }),
    error: z.string().nullable().meta({ description: 'Warum das Inventar gerade nicht verfügbar ist' }),
    spools: z.array(SpoolSchema).meta({ description: 'Filamentspulen mit Rest > 0' }),
  })
  .meta({ id: 'FilamentOverview' });
export type FilamentOverview = z.infer<typeof FilamentOverviewSchema>;

// ---------------------------------------------------------------------------------------------------------
// Web Push
// ---------------------------------------------------------------------------------------------------------

export const PushKeySchema = z
  .object({
    public_key: z.string().meta({ description: 'VAPID-Schlüssel (applicationServerKey), base64url' }),
  })
  .meta({ id: 'PushKey' });

export const PushSubscriptionSchema = z
  .object({
    endpoint: z.url({ protocol: /^https$/ }).max(2000),
    keys: z.object({ p256dh: z.string().min(80).max(200), auth: z.string().min(16).max(64) }),
  })
  .meta({ id: 'PushSubscription', description: 'Wie `PushSubscription.toJSON()` im Browser' });
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionSchema>;

export const PushUnsubscribeSchema = z
  .object({ endpoint: z.url({ protocol: /^https$/ }).max(2000) })
  .meta({ id: 'PushUnsubscribe' });

export const PushTestResultSchema = z
  .object({
    sent: z.number().int().min(0).meta({ description: 'Erfolgreich zugestellt' }),
    failed: z.number().int().min(0),
    removed: z.number().int().min(0).meta({ description: 'Abgelaufene Geräte, die entfernt wurden' }),
  })
  .meta({ id: 'PushTestResult' });
export type PushTestResult = z.infer<typeof PushTestResultSchema>;

// ---------------------------------------------------------------------------------------------------------
// API-Tokens
// ---------------------------------------------------------------------------------------------------------

export const ApiTokenSchema = z
  .object({
    id: IdSchema,
    name: z.string(),
    prefix: z.string().meta({ description: 'Anfang des Tokens zum Wiedererkennen', example: 'pq_3fA9x' }),
    created_at: TimestampSchema,
    last_used_at: TimestampSchema.nullable(),
  })
  .meta({ id: 'ApiToken' });
export type ApiToken = z.infer<typeof ApiTokenSchema>;

export const ApiTokenListSchema = z.object({ tokens: z.array(ApiTokenSchema) }).meta({ id: 'ApiTokenList' });

export const ApiTokenCreateSchema = z
  .object({
    name: z.string().trim().min(1, msg('token_name_empty')).max(60, msg('token_name_too_long')),
  })
  .meta({ id: 'ApiTokenCreate', example: { name: 'Claude' } });

export const ApiTokenCreatedSchema = ApiTokenSchema.extend({
  token: z.string().meta({ description: 'Nur jetzt sichtbar – danach nicht mehr abrufbar' }),
}).meta({ id: 'ApiTokenCreated' });
export type ApiTokenCreated = z.infer<typeof ApiTokenCreatedSchema>;

// ---------------------------------------------------------------------------------------------------------
// Speicher und Backups (Admin)
// ---------------------------------------------------------------------------------------------------------

export const StorageSchema = z
  .object({
    files: z.number().int().min(0).meta({ description: 'Gespeicherte Dateien' }),
    bytes: z.number().int().min(0),
    purgeable_files: z
      .number()
      .int()
      .min(0)
      .meta({ description: 'Frist abgelaufen, werden beim nächsten Lauf gelöscht' }),
    purgeable_bytes: z.number().int().min(0),
    retention_days: z.number().int(),
  })
  .meta({ id: 'Storage' });
export type Storage = z.infer<typeof StorageSchema>;

export const PurgeResultSchema = z
  .object({ files: z.number().int().min(0), bytes: z.number().int().min(0) })
  .meta({ id: 'PurgeResult', description: 'Gelöschte Dateien' });
export type PurgeResult = z.infer<typeof PurgeResultSchema>;

export const BackupSchema = z
  .object({
    name: z.string().meta({ example: 'druckwarteschlange-2026-12-13T03-30-00Z.json' }),
    size: z.number().int().min(0).meta({ description: 'Größe in Bytes' }),
    created_at: TimestampSchema,
  })
  .meta({ id: 'Backup', description: 'Gespeichertes Backup (Inhalt wie `GET /api/admin/export`) in R2' });
export type Backup = z.infer<typeof BackupSchema>;

export const BackupListSchema = z
  .object({ backups: z.array(BackupSchema).meta({ description: 'Neueste zuerst' }) })
  .meta({ id: 'BackupList' });

export const ExportSchema = z
  .object({
    exported_at: TimestampSchema,
    users: z.array(UserSchema).meta({ description: 'Ohne PIN-Hashes' }),
    jobs: z.array(JobSchema),
    events: z.array(JobEventSchema),
    inventory: InventoryExportSchema,
  })
  .meta({ id: 'Export', description: 'Alle Daten außer PINs, Sessions, Tokens und den Dateien selbst' });
export type Export = z.infer<typeof ExportSchema>;
