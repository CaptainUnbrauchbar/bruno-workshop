// DOM-free logic of the request form: form state ↔ API body, validation, errors from the server.

import { MAX_LINKS, MAX_QUANTITY, type ColorMode, type Printer } from '../../shared/jobs';
import type { Job, JobCreateInput } from '../../shared/schemas';
import type { Messages } from '../i18n';

export interface JobFormValues {
  printer: Printer;
  title: string;
  description: string;
  /** As text, so the field may be empty while typing. */
  quantity: string;
  material: string;
  color: string;
  /** Colour value of the chosen spool (#RRGGBB) or empty. */
  color_hex: string;
  /** Chosen spool from the inventory. */
  spool_id: number | null;
  paper_size: string;
  color_mode: ColorMode;
  duplex: boolean;
  needed_by: string;
  /** Empty entries are ignored on saving. */
  links: string[];
}

export function emptyForm(printer: Printer = '3d'): JobFormValues {
  return {
    printer,
    title: '',
    description: '',
    quantity: '1',
    material: '',
    color: '',
    color_hex: '',
    spool_id: null,
    paper_size: 'A4',
    color_mode: 'bw',
    duplex: false,
    needed_by: '',
    links: [''],
  };
}

export function formFromJob(job: Job): JobFormValues {
  return {
    printer: job.printer,
    title: job.title,
    description: job.description,
    quantity: String(job.quantity),
    material: job.material ?? '',
    color: job.color ?? '',
    color_hex: job.color_hex ?? '',
    spool_id: job.spool_id,
    paper_size: job.paper_size ?? 'A4',
    color_mode: job.color_mode ?? 'bw',
    duplex: job.duplex ?? false,
    needed_by: job.needed_by ?? '',
    links: job.links.length > 0 ? job.links.map((l) => l.url) : [''],
  };
}

/** Adds a missing https:// ("printables.com/model/1" → "https://printables.com/model/1"). */
export function normalizeUrl(input: string): string {
  const value = input.trim();
  if (value === '' || /^[a-z][a-z0-9+.-]*:/i.test(value)) return value;
  return `https://${value.replace(/^\/+/, '')}`;
}

export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.includes('.');
  } catch {
    return false;
  }
}

export type FormErrors = Partial<Record<string, string>>;

/** Validates the form and builds the API body. Error keys: field name or `links.<index>`. */
export function buildJobBody(
  values: JobFormValues,
  t: Messages,
): { body: JobCreateInput | null; errors: FormErrors } {
  const errors: FormErrors = {};
  const title = values.title.trim();
  const description = values.description.trim();
  if (!title) errors.title = t.form.titleRequired;
  if (!description) errors.description = t.form.descriptionRequired;

  const quantity = Number(values.quantity.trim());
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
    errors.quantity = t.form.quantityInvalid(MAX_QUANTITY);
  }

  const links: { url: string; label: null }[] = [];
  values.links.forEach((raw, index) => {
    const url = normalizeUrl(raw);
    if (url === '') return;
    if (!isHttpUrl(url)) errors[`links.${index}`] = t.form.linkInvalid;
    else links.push({ url, label: null });
  });
  if (links.length > MAX_LINKS) errors.links = t.form.tooManyLinks(MAX_LINKS);

  if (Object.keys(errors).length > 0) return { body: null, errors };

  const is3d = values.printer === '3d';
  const body: JobCreateInput = {
    printer: values.printer,
    title,
    description,
    quantity,
    links,
    needed_by: values.needed_by || null,
    material: is3d ? values.material.trim() || null : null,
    color: is3d ? values.color.trim() || null : null,
    color_hex: is3d && /^#[0-9a-fA-F]{6}$/.test(values.color_hex) ? values.color_hex : null,
    spool_id: is3d ? values.spool_id : null,
    paper_size: is3d ? null : values.paper_size.trim() || null,
    color_mode: is3d ? null : values.color_mode,
    duplex: is3d ? null : values.duplex,
  };
  return { body, errors };
}

/**
 * Maps errors from the server (`details[].path`) to form fields. `links.2.url` belongs to the 3rd non-empty
 * link; `linkIndexes` translates that back to the row in the form.
 */
export function errorsFromDetails(
  details: { path: string; message: string }[],
  values: JobFormValues,
): FormErrors {
  const linkIndexes = values.links.flatMap((raw, i) => (normalizeUrl(raw) === '' ? [] : [i]));
  const errors: FormErrors = {};
  for (const { path, message } of details) {
    const link = /^links\.(\d+)/.exec(path);
    if (link) {
      const row = linkIndexes[Number(link[1])];
      errors[row === undefined ? 'links' : `links.${row}`] = message;
    } else {
      errors[path.split('.')[0] ?? path] = message;
    }
  }
  return errors;
}
