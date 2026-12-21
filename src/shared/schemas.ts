// The single source for validation, types and OpenAPI (via `.meta({ id })`). Pure zod, no Hono.
// Own messages are keys (`msg('title_empty')`); the Worker translates them into the language of the request
// (src/shared/i18n/api/). zod's built-in messages come in the default language (z.config in the Worker).
import { z } from 'zod';
import { BridgeRecordsSchema } from './bridgeRecords';
import { API_TOKEN_KINDS } from './bridgeRules';
import type { ValidationKey } from './i18n/api';
import { LANGUAGES } from './i18n/core';
import { InventoryExportSchema } from './inventory/schemas';
import { PERMISSIONS, normalizePermissions } from './permissions';
import { PUSH_EVENTS } from './pushEvents';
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

/** Own error message as a key of the catalog. */
const msg = (key: ValidationKey) => ({ error: key });

// ---------------------------------------------------------------------------------------------------------
// Basic types
// ---------------------------------------------------------------------------------------------------------

const IdSchema = z.number().int().positive();
const TimestampSchema = z.string().meta({ description: 'ISO-8601 UTC', example: '2026-12-12T14:03:00Z' });

export const ErrorCodeSchema = z.enum([
  'not_found',
  'validation_error',
  'conflict',
  'precondition_failed',
  'unauthorized',
  'forbidden',
  'rate_limited',
  'unavailable',
  'internal',
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ErrorResponseSchema = z
  .object({
    error: z.object({
      code: ErrorCodeSchema,
      message: z.string().meta({
        description:
          'Human-readable message in the language from `Accept-Language`, otherwise in the default language',
      }),
      details: z
        .array(z.object({ path: z.string(), message: z.string() }))
        .optional()
        .meta({ description: 'Only with `validation_error`: the fields concerned' }),
      current: z
        .record(z.string(), z.string().nullable())
        .optional()
        .meta({
          description:
            'Only with `precondition_failed`: the stored value of each field of `if_current` that did not match, ' +
            '`null` when the field is empty',
        }),
    }),
  })
  .meta({ id: 'Error' });
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;

// ---------------------------------------------------------------------------------------------------------
// Users and sign-in
// ---------------------------------------------------------------------------------------------------------

export const RoleSchema = z.enum(['admin', 'user']).meta({
  id: 'Role',
  description: '`admin` sees and manages all jobs and users, `user` only their own jobs',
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
      `${PIN_MIN}–${PIN_MAX} characters without spaces, 6 digits recommended. For admins at least ` +
      `${ADMIN_PIN_MIN} characters (PIN or password).`,
  });

export const PermissionSchema = z.enum(PERMISSIONS).meta({
  id: 'Permission',
  description:
    "`jobs.3d` / `jobs.paper`: create print requests for that printer; `queue.position`: see on one's own " +
    "waiting request how many are ahead (`queue_position`); `camera.own`: see the camera on one's own request " +
    'while it prints and shortly after; `camera.always`: see the live camera any time (implies `camera.own`); ' +
    "`slicing.own`: slice one's own 3D requests in the app; `inventory.part` / `inventory.filament` / " +
    '`inventory.tool`: read the items of that kind (read-only); `api_tokens`: create personal API tokens (which ' +
    'never reach the camera). Admins have every permission; operating the printer is for admins only.',
});

/** Unique codes in a fixed order; repeats are dropped. */
const PermissionListSchema = z
  .array(PermissionSchema)
  .max(PERMISSIONS.length * 2)
  .transform((list) => normalizePermissions(list))
  .meta({ description: 'Permissions beyond the role; ignored for admins, who have all of them' });

export const SessionUserSchema = z
  .object({
    id: IdSchema,
    name: z.string(),
    role: RoleSchema,
    permissions: z.array(PermissionSchema).meta({
      description: 'Permissions granted beyond the role (admins have every permission anyway)',
    }),
  })
  .meta({ id: 'SessionUser' });
export type SessionUser = z.infer<typeof SessionUserSchema>;

export const UserSchema = z
  .object({
    id: IdSchema,
    name: z.string(),
    role: RoleSchema,
    permissions: z.array(PermissionSchema).meta({
      description: 'Permissions granted beyond the role (for admins they do not matter: admins have all)',
    }),
    active: z.boolean().meta({ description: 'Deactivated users cannot sign in' }),
    created_at: TimestampSchema,
    updated_at: TimestampSchema,
    last_login_at: TimestampSchema.nullable(),
    job_count: z.number().int().min(0).meta({ description: 'All jobs of the person' }),
    open_job_count: z.number().int().min(0).meta({ description: 'Waiting, printing or ready for pickup' }),
  })
  .meta({ id: 'User' });
export type User = z.infer<typeof UserSchema>;

export const UserListSchema = z.object({ users: z.array(UserSchema) }).meta({ id: 'UserList' });
export type UserList = z.infer<typeof UserListSchema>;

export const UserCreateSchema = z
  .object({
    name: userNameField,
    pin: PinSchema,
    role: RoleSchema.default('user'),
    permissions: PermissionListSchema.optional().meta({
      description:
        'Without the field a new person gets the defaults (`jobs.3d`, `jobs.paper`, `queue.position`, ' +
        '`camera.own`); an empty list grants nothing. Ignored for admins, who have all of them.',
    }),
  })
  .meta({
    id: 'UserCreate',
    example: { name: 'Max', pin: '482913', permissions: ['jobs.3d', 'jobs.paper', 'inventory.filament'] },
  });
export type UserCreate = z.infer<typeof UserCreateSchema>;
export type UserCreateInput = z.input<typeof UserCreateSchema>;

export const UserPatchSchema = z
  .object({
    name: userNameField,
    pin: PinSchema,
    role: RoleSchema,
    active: z.boolean(),
    permissions: PermissionListSchema.meta({
      description:
        'Replaces the permissions as a whole. Without `api_tokens` (and not admin) the API tokens of the person ' +
        'are deleted.',
    }),
  })
  .partial()
  .meta({
    id: 'UserPatch',
    description: 'A new PIN, deactivating or a change of role signs out all devices of the person.',
    example: { permissions: ['inventory.part', 'inventory.filament'] },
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
  description: '`en` = English, `de` = German',
});

export const AuthStatusSchema = z
  .object({
    authenticated: z.boolean(),
    user: SessionUserSchema.nullable(),
    setup_required: z.boolean().meta({
      description: '`true`: there is no user yet (first-time setup through `npm run user:create`)',
    }),
    language: LanguageSchema.nullable().meta({
      description:
        'Language chosen in the account; `null` = the default of the instance (also without sign-in)',
    }),
    default_language: LanguageSchema.meta({
      description: 'Default language of the instance (app.config.ts)',
    }),
  })
  .meta({ id: 'AuthStatus' });
export type AuthStatus = z.infer<typeof AuthStatusSchema>;

export const AccountPatchSchema = z
  .object({
    language: LanguageSchema.nullable().meta({
      description: '`null` = use the default of the instance again',
    }),
  })
  .meta({ id: 'AccountPatch', example: { language: 'de' } });
export type AccountPatch = z.infer<typeof AccountPatchSchema>;

// ---------------------------------------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------------------------------------

export const PrinterSchema = z.enum(PRINTERS).meta({
  id: 'Printer',
  description: '`3d` = 3D printer, `paper` = ordinary (paper) printer. Every printer has a queue of its own.',
});

export const JobStatusSchema = z.enum(JOB_STATUSES).meta({
  id: 'JobStatus',
  description:
    '`queued` waiting, `printing` being printed, `done` ready for pickup, `picked_up` picked up, `rejected` rejected',
});

export const FileKindSchema = z.enum(FILE_KINDS).meta({
  id: 'FileKind',
  description: '`model` = STL/3MF/OBJ/STEP, `image` = photo (WebP/JPEG), `document` = PDF',
});

export const ColorModeSchema = z.enum(COLOR_MODES).meta({ id: 'ColorMode' });

export const LinkSchema = z
  .object({
    url: z.url({ protocol: /^https?$/, ...msg('link_protocol') }).max(2000, msg('link_too_long')),
    label: z.string().trim().max(100).nullable(),
  })
  .meta({ id: 'Link', example: { url: 'https://www.printables.com/model/12345', label: 'Original model' } });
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
    url: z.string().meta({ example: '/api/files/3/bracket.stl' }),
    volume_cm3: z
      .number()
      .nullable()
      .meta({ description: 'Models only: volume (solid) in cm³, computed in the browser' }),
    size_mm: z
      .tuple([z.number(), z.number(), z.number()])
      .nullable()
      .meta({ description: 'Models only: dimensions X × Y × Z in mm', example: [42, 18, 12.5] }),
    deleted_at: TimestampSchema.nullable().meta({
      description: 'Deleted (retention period expired, or by hand); the file can then no longer be fetched',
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
    material: z.string().nullable().meta({ description: '3D only: the material asked for' }),
    color: z.string().nullable().meta({ description: '3D only: the colour asked for' }),
    color_hex: z.string().nullable().meta({ description: '3D only: colour value of the chosen spool' }),
    spool_id: IdSchema.nullable().meta({
      description: '3D only: the chosen or used spool (item ID in the inventory)',
    }),
    filament_used_g: z.number().nullable().meta({ description: 'Usage recorded when marked as done, in g' }),
    filament_cost_eur: z
      .number()
      .nullable()
      .meta({ description: 'Filament cost recorded when marked as done, in €' }),
    filament_deducted: z.boolean().meta({ description: 'The usage was taken off the inventory' }),
    paper_size: z.string().nullable().meta({ description: 'Paper only: paper size' }),
    color_mode: ColorModeSchema.nullable().meta({ description: 'Paper only' }),
    duplex: z.boolean().nullable().meta({ description: 'Paper only: double-sided' }),
    needed_by: z.string().nullable().meta({ description: 'Wanted by (date)', example: '2026-12-20' }),
    queue_position: z
      .number()
      .int()
      .min(1)
      .nullable()
      .meta({
        description:
          'Place in the queue of the printer (1 = next; the requests ahead are this minus 1), in the order of the ' +
          'admin queue. Only with `queued`, and only for admins and people with the permission `queue.position` ' +
          '(otherwise `null`).',
      }),
    via_api: z.boolean().meta({
      description:
        'Submitted with an API token: lower priority, new jobs from the app line up in front of it',
    }),
    files: z.array(JobFileSchema),
    comment_count: z.number().int().min(0).meta({ description: 'Messages in the history' }),
    unread_count: z
      .number()
      .int()
      .min(0)
      .meta({ description: 'Unread messages from others, for the signed-in person' }),
    last_activity_at: TimestampSchema.meta({ description: 'Last message or change' }),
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
  .meta({ id: 'QueueSummary', description: 'Length of the queues (all people)' });
export type QueueSummary = z.infer<typeof QueueSummarySchema>;

export const JobListSchema = z
  .object({ jobs: z.array(JobSchema), queues: QueueSummarySchema })
  .meta({ id: 'JobList' });
export type JobList = z.infer<typeof JobListSchema>;

const shortText = (max: number) => z.string().trim().max(max).nullable();

// Base without defaults: otherwise `.partial()` in zod 4 would insert the defaults into PATCH requests.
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
    description: 'Fields of the other printer are ignored (e.g. `material` with `paper`).',
    example: {
      printer: '3d',
      title: 'Bracket for a bike light',
      description: 'Fits a 25 mm handlebar, see the link. Black if possible.',
      links: [{ url: 'https://www.printables.com/model/12345', label: null }],
      quantity: 2,
      material: 'PETG',
      color: 'Black',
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
      'Only the fields sent change; `links` is replaced as a whole. Another printer puts the job into the queue ' +
      'of that printer anew (API jobs at the end, app jobs in front of the API jobs).',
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
    spool_id: IdSchema.nullable().meta({ description: 'Spool in the inventory (`items.id`)' }),
    grams: z.number().min(0, msg('grams_negative')).max(10_000, msg('grams_too_large')),
    deduct: z
      .boolean()
      .optional()
      .meta({
        description:
          'Deprecated and ignored: a person never deducts a print by hand – the printer bridge deducts what a print ' +
          'used from its spool (a booking). Correct a spool by weighing it in the inventory. Old clients may still ' +
          'send it.',
        deprecated: true,
      }),
  })
  .meta({ id: 'FilamentUsage' });
export type FilamentUsage = z.infer<typeof FilamentUsageSchema>;

export const AdminJobPatchSchema = z
  .object({
    status: JobStatusSchema.optional(),
    comment: commentBody.optional().meta({
      description:
        'Message with the status change, e.g. the reason for a rejection or where the finished part is',
    }),
    filament: FilamentUsageSchema.optional().meta({
      description: '3D only: record the usage (makes sense with `status: done`)',
    }),
  })
  .meta({
    id: 'AdminJobPatch',
    description:
      'Set the status (with an optional message) and record the filament usage. Back to `queued`: from printing ' +
      'to the front, otherwise to the end.',
    example: {
      status: 'done',
      comment: 'It is on the shelf next to the door.',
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
    .meta({ description: 'Original file name including the extension', example: 'bracket.stl' }),
  volume_cm3: z.coerce
    .number()
    .min(0)
    .max(1_000_000)
    .optional()
    .meta({ description: 'Models only: volume in cm³ (computed by the browser)' }),
  size_x: dimension.meta({ description: 'Models only: width in mm' }),
  size_y: dimension.meta({ description: 'Models only: depth in mm' }),
  size_z: dimension.meta({ description: 'Models only: height in mm' }),
});

// ---------------------------------------------------------------------------------------------------------
// History (messages and status changes)
// ---------------------------------------------------------------------------------------------------------

export const JobEventSchema = z
  .object({
    id: IdSchema,
    job_id: IdSchema,
    user_id: IdSchema.nullable(),
    user_name: z.string().nullable().meta({ description: '`null` = the person was deleted' }),
    kind: z.enum(['comment', 'status']),
    status: JobStatusSchema.nullable().meta({ description: 'Only with `kind: status`: the new status' }),
    body: z.string().nullable().meta({ description: 'Text of the message (optional with status changes)' }),
    created_at: TimestampSchema,
    bridge_event_id: z
      .string()
      .nullable()
      .meta({
        description:
          'Set on a status change the printer reported (the id of the report of the printer bridge); `null` on ' +
          'everything a person wrote. Such an entry has no author: `user_id` and `user_name` are `null`',
      }),
  })
  .meta({ id: 'JobEvent' });
export type JobEvent = z.infer<typeof JobEventSchema>;

export const JobEventListSchema = z
  .object({ events: z.array(JobEventSchema).meta({ description: 'Oldest first' }) })
  .meta({ id: 'JobEventList' });

export const CommentCreateSchema = z
  .object({ body: commentBody })
  .meta({ id: 'CommentCreate', example: { body: 'Would grey work too?' } });

export const ReadMarkSchema = z
  .object({ last_event_id: z.number().int().min(0) })
  .meta({ id: 'ReadMark', description: 'Read up to this entry' });

// ---------------------------------------------------------------------------------------------------------
// Filament (from the inventory)
// ---------------------------------------------------------------------------------------------------------

export const SpoolSchema = z
  .object({
    id: IdSchema.meta({ description: 'Item ID in the inventory' }),
    name: z.string(),
    material: z.string().nullable(),
    color_name: z.string().nullable(),
    color_hex: z.string().nullable(),
    manufacturer: z.string().nullable(),
    remaining_g: z.number(),
    price_per_kg: z
      .number()
      .nullable()
      .meta({ description: 'From the price of the spool and its nominal weight, `null` without a price' }),
    image_url: z.string().nullable().meta({
      description: 'Photo of the spool from the inventory; `null` without a photo',
      example: '/api/filaments/7/image/0b8f6c1e-6d1a-4c55-9a7e-2f1d3b4c5a6e.webp',
    }),
  })
  .meta({ id: 'Spool' });
export type Spool = z.infer<typeof SpoolSchema>;

export const FilamentOverviewSchema = z
  .object({
    connected: z.boolean().meta({
      description:
        'There is filament in the inventory to choose from. `false`: no filament in the inventory (then the ' +
        'app offers its basic choice), or the inventory could not be read (`error`)',
    }),
    error: z.string().nullable().meta({ description: 'Why the inventory is not available right now' }),
    spools: z.array(SpoolSchema).meta({ description: 'Filament spools with something left (rest > 0)' }),
  })
  .meta({ id: 'FilamentOverview' });
export type FilamentOverview = z.infer<typeof FilamentOverviewSchema>;

// ---------------------------------------------------------------------------------------------------------
// Web Push
// ---------------------------------------------------------------------------------------------------------

export const PushKeySchema = z
  .object({
    public_key: z.string().meta({ description: 'VAPID key (applicationServerKey), base64url' }),
  })
  .meta({ id: 'PushKey' });

export const PushSubscriptionSchema = z
  .object({
    endpoint: z.url({ protocol: /^https$/ }).max(2000),
    keys: z.object({ p256dh: z.string().min(80).max(200), auth: z.string().min(16).max(64) }),
  })
  .meta({ id: 'PushSubscription', description: 'As `PushSubscription.toJSON()` in the browser' });
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionSchema>;

export const PushUnsubscribeSchema = z
  .object({ endpoint: z.url({ protocol: /^https$/ }).max(2000) })
  .meta({ id: 'PushUnsubscribe' });

export const PushTestResultSchema = z
  .object({
    sent: z.number().int().min(0).meta({ description: 'Delivered successfully' }),
    failed: z.number().int().min(0),
    removed: z.number().int().min(0).meta({ description: 'Expired devices that were removed' }),
  })
  .meta({ id: 'PushTestResult' });
export type PushTestResult = z.infer<typeof PushTestResultSchema>;

export const PushEventSchema = z.enum(PUSH_EVENTS).meta({
  id: 'PushEvent',
  description:
    'A kind of push. `request_printing`, `request_done`, `request_other` (back in the queue, picked up, ' +
    'rejected): the status of your own requests. Admins only: `print_finished` (clear the plate), `print_failed` ' +
    '(the printer ended a print failed, with its error), `print_paused` (by the printer: filament ran out, a ' +
    'filament change, an error), `hms_error`',
});

export const PushPreferenceSchema = z
  .object({
    event: PushEventSchema,
    enabled: z.boolean(),
    default: z.boolean().meta({ description: 'What applies without a switch of your own' }),
  })
  .meta({ id: 'PushPreference' });
export type PushPreference = z.infer<typeof PushPreferenceSchema>;

export const PushPreferencesSchema = z
  .object({
    preferences: z
      .array(PushPreferenceSchema)
      .meta({ description: 'The switches you have, in the order of the app' }),
  })
  .meta({ id: 'PushPreferences' });
export type PushPreferences = z.infer<typeof PushPreferencesSchema>;

export const PushPreferencesPatchSchema = z
  .partialRecord(PushEventSchema, z.boolean())
  .refine((patch) => Object.keys(patch).length > 0, msg('push_preferences_empty'))
  .meta({
    id: 'PushPreferencesPatch',
    description: 'Only the switches to change; an admin-only one is refused for everybody else',
    example: { request_done: true, print_paused: false },
  });
export type PushPreferencesPatch = z.infer<typeof PushPreferencesPatchSchema>;

// ---------------------------------------------------------------------------------------------------------
// API tokens
// ---------------------------------------------------------------------------------------------------------

export const ApiTokenKindSchema = z.enum(API_TOKEN_KINDS).meta({
  id: 'ApiTokenKind',
  description:
    '`personal`: acts with the rights of its person. `bridge` (admins only): the token of the printer bridge, ' +
    'which reaches /api/bridge/* and the inventory calls the bridge makes, and nothing else',
});

export const ApiTokenSchema = z
  .object({
    id: IdSchema,
    name: z.string(),
    kind: ApiTokenKindSchema,
    prefix: z.string().meta({ description: 'Start of the token, to recognise it', example: 'pq_3fA9x' }),
    created_at: TimestampSchema,
    last_used_at: TimestampSchema.nullable(),
  })
  .meta({ id: 'ApiToken' });
export type ApiToken = z.infer<typeof ApiTokenSchema>;

export const ApiTokenListSchema = z.object({ tokens: z.array(ApiTokenSchema) }).meta({ id: 'ApiTokenList' });

export const ApiTokenCreateSchema = z
  .object({
    name: z.string().trim().min(1, msg('token_name_empty')).max(60, msg('token_name_too_long')),
    kind: ApiTokenKindSchema.default('personal'),
  })
  .meta({ id: 'ApiTokenCreate', example: { name: 'Claude' } });

export const ApiTokenCreatedSchema = ApiTokenSchema.extend({
  token: z.string().meta({ description: 'Visible only now – it cannot be fetched again later' }),
}).meta({ id: 'ApiTokenCreated' });
export type ApiTokenCreated = z.infer<typeof ApiTokenCreatedSchema>;

// ---------------------------------------------------------------------------------------------------------
// Storage and backups (admin)
// ---------------------------------------------------------------------------------------------------------

export const StorageSchema = z
  .object({
    files: z.number().int().min(0).meta({ description: 'Stored files' }),
    bytes: z.number().int().min(0),
    purgeable_files: z
      .number()
      .int()
      .min(0)
      .meta({ description: 'Retention period expired; deleted by the next run' }),
    purgeable_bytes: z.number().int().min(0),
    retention_days: z.number().int(),
  })
  .meta({ id: 'Storage' });
export type Storage = z.infer<typeof StorageSchema>;

export const PurgeResultSchema = z
  .object({ files: z.number().int().min(0), bytes: z.number().int().min(0) })
  .meta({ id: 'PurgeResult', description: 'Deleted files' });
export type PurgeResult = z.infer<typeof PurgeResultSchema>;

export const BackupSchema = z
  .object({
    name: z.string().meta({ example: 'druckwarteschlange-2026-12-13T03-30-00Z.json' }),
    size: z.number().int().min(0).meta({ description: 'Size in bytes' }),
    created_at: TimestampSchema,
  })
  .meta({ id: 'Backup', description: 'A stored backup in R2 (content as from `GET /api/admin/export`)' });
export type Backup = z.infer<typeof BackupSchema>;

export const BackupListSchema = z
  .object({ backups: z.array(BackupSchema).meta({ description: 'Newest first' }) })
  .meta({ id: 'BackupList' });

export const ExportSchema = z
  .object({
    exported_at: TimestampSchema,
    users: z.array(UserSchema).meta({ description: 'Without PIN hashes' }),
    jobs: z.array(JobSchema),
    events: z.array(JobEventSchema),
    inventory: InventoryExportSchema,
    bridge: BridgeRecordsSchema,
  })
  .meta({ id: 'Export', description: 'All data except PINs, sessions, tokens and the files themselves' });
export type Export = z.infer<typeof ExportSchema>;
