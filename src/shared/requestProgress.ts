// What the pages of a request read besides the request itself:
// - GET /api/jobs/{id}/progress: the little an open page asks for again and again while its request prints – the
//   status, the latest progress snapshot and a mark that changes when anything else of the request did.
// - GET /api/admin/jobs/{id}/bridge-events: what the printer bridge reported for the request and what each report
//   did to it, for the admin who asks why a request is where it is.

import { z } from 'zod';
import { MachineProgressSchema } from './bridgeChannel';
import { JobStatusSchema } from './schemas';

export const RequestProgressSchema = z
  .object({
    status: JobStatusSchema,
    progress: MachineProgressSchema.nullable().meta({
      description:
        'The latest snapshot of the printer bridge, or null when it sent none (also for a paper job). With ' +
        '`stale: true` its figures are old: say that the progress is unknown instead of showing them',
    }),
    age_seconds: z
      .number()
      .int()
      .min(0)
      .nullable()
      .meta({
        description:
          'How long ago the app received the snapshot, by its own clock. A page adds the time since it got this ' +
          'answer, so it needs no clock of its own to tell fresh from old',
      }),
    plate: z.number().int().nullable().meta({
      description:
        'The plate of the file the snapshot is about, when the bridge has reported its machine job',
    }),
    plates_done: z.number().int().min(0).meta({
      description: 'Plates of this job that have finished and were not called failed',
    }),
    revision: z.string().meta({
      description:
        'Changes whenever the status, a machine job or a filament booking of the job changes: read ' +
        '`GET /api/jobs/{id}` again then, and not otherwise',
    }),
  })
  .meta({
    id: 'RequestProgress',
    description: 'The live state of a job, small enough to ask for every 30 s',
  });
export type RequestProgress = z.infer<typeof RequestProgressSchema>;

export const BridgeReportSchema = z
  .object({
    id: z.string(),
    type: z.string().meta({ description: '`job_started`, `job_completed`, `job_failed`, …' }),
    job_id: z.number().int().nullable().meta({ description: 'The machine job of the bridge' }),
    filename: z.string().nullable(),
    plate: z.number().int().nullable(),
    occurred_at: z.string().meta({ description: 'When it happened on the machine' }),
    received_at: z.string().meta({ description: 'When the app got the report' }),
    result: z.enum(['applied', 'recorded', 'ignored']),
    reason: z.string().nullable().meta({
      description: 'With `ignored`: `request_closed`, `superseded` (a person set the status since), …',
    }),
    status_before: JobStatusSchema.nullable(),
    status_after: JobStatusSchema.nullable().meta({
      description: 'Equal to `status_before` when the report changed nothing',
    }),
    failure_reason: z
      .string()
      .nullable()
      .meta({ description: 'Of a failed machine job, as the bridge says it' }),
    outcome: z.string().nullable().meta({ description: '`good` or `bad`, said at the plate' }),
    open_jobs: z.number().int().nullable().meta({
      description: 'How many other machine jobs of the job the bridge still held',
    }),
  })
  .meta({ id: 'BridgeReport', description: 'A report of the printer bridge about a job, and what it did' });
export type BridgeReport = z.infer<typeof BridgeReportSchema>;

export const BridgeReportListSchema = z
  .object({
    events: z.array(BridgeReportSchema).meta({ description: 'Oldest first; the newest 200' }),
  })
  .meta({ id: 'BridgeReportList' });
