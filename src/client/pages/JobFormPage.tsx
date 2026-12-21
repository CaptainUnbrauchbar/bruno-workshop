// Submit or edit a job. Order when saving: create/update the job → remove the marked files → upload the new
// files one after another (with progress). If a file fails, the job stays saved and the message names the
// file.
// Only the printers the person may request are offered (`jobs.3d` / `jobs.paper`; editing keeps the job's own
// printer); without either a notice stands instead of the form.

import { Ban, FileQuestion, LoaderCircle, Minus, Plus, X } from 'lucide-react';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { COLOR_MODES, MAX_LINKS, MAX_QUANTITY, canEditJob, type Printer } from '../../shared/jobs';
import { canRequestAny, canSeeQueuePosition, requestablePrinters } from '../../shared/permissions';
import type { Job } from '../../shared/schemas';
import { ApiError, api, errorMessage, uploadFile } from '../api/client';
import { useCreateJob, useCurrentUser, useJob, useMyJobs, useRefreshJob, useUpdateJob } from '../api/queries';
import { CostComparison, CostSummary, useCostView } from '../components/CostComparison';
import { EmptyState } from '../components/EmptyState';
import { FilamentSelector, type FilamentValue } from '../components/FilamentSelector';
import type { PendingFile } from '../components/FilePicker';
import { FilePicker } from '../components/FilePicker';
import { FormField, SuggestionChips } from '../components/FormField';
import { PRINTER_ICONS } from '../components/JobBadges';
import { PageHeader } from '../components/PageHeader';
import { ErrorState } from '../components/QueryState';
import { useT } from '../i18n';
import { appName } from '../lib/appConfig';
import { cn } from '../lib/cn';
import { totalVolume, volumesOfFiles } from '../lib/filament';
import {
  buildJobBody,
  emptyForm,
  errorsFromDetails,
  formFromJob,
  type FormErrors,
  type JobFormValues,
} from '../lib/jobForm';
import { positionText } from '../lib/jobs';
import { useOnline } from '../lib/online';
import { toast } from '../lib/toast';

function todayIso(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="section-title">{title}</h2>
      {children}
    </section>
  );
}

interface Progress {
  index: number;
  total: number;
  fraction: number;
  name: string;
}

function JobForm({ mode, job }: { mode: 'create' | 'edit'; job?: Job }) {
  const t = useT();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const online = useOnline();
  const user = useCurrentUser();
  const allowed = user ? requestablePrinters(user) : [];
  // Editing keeps the job's own printer on offer, even if the person may no longer request it.
  const printers: Printer[] = job && !allowed.includes(job.printer) ? [job.printer, ...allowed] : allowed;
  const wanted: Printer = params.get('printer') === 'paper' ? 'paper' : '3d';
  const initialPrinter: Printer = allowed.includes(wanted) ? wanted : (allowed[0] ?? wanted);
  const [values, setValues] = useState<JobFormValues>(() =>
    job ? formFromJob(job) : emptyForm(initialPrinter),
  );
  const [errors, setErrors] = useState<FormErrors>({});
  // Raised when the cost comparison chooses a material: the filament choice then starts afresh.
  const [filamentKey, setFilamentKey] = useState(0);
  const { data: myJobs } = useMyJobs();
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [removedIds, setRemovedIds] = useState<ReadonlySet<number>>(new Set());
  const [progress, setProgress] = useState<Progress | null>(null);
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const create = useCreateJob();
  const update = useUpdateJob();
  const refreshJob = useRefreshJob();

  function set<K extends keyof JobFormValues>(key: K, value: JobFormValues[K]) {
    setValues((v) => ({ ...v, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  }

  function setFilament(patch: Partial<FilamentValue>) {
    setValues((v) => ({ ...v, ...patch }));
  }

  function setLink(index: number, value: string) {
    setValues((v) => ({ ...v, links: v.links.map((l, i) => (i === index ? value : l)) }));
    if (errors[`links.${index}`]) setErrors((e) => ({ ...e, [`links.${index}`]: undefined }));
  }

  function removeLink(index: number) {
    setValues((v) => ({ ...v, links: v.links.length > 1 ? v.links.filter((_, i) => i !== index) : [''] }));
    setErrors((e) => {
      // Errors of the link rows are tied to the index; after removing one, let them be checked again.
      const next = { ...e };
      for (const key of Object.keys(next)) if (key.startsWith('links')) delete next[key];
      return next;
    });
  }

  function focusFirstError() {
    requestAnimationFrame(() =>
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { body, errors: found } = buildJobBody(values, t);
    if (!body) {
      setErrors(found);
      focusFirstError();
      return;
    }
    setSaving(true);
    let saved: Job;
    try {
      saved =
        mode === 'edit' && job
          ? await update.mutateAsync({ id: job.id, patch: body })
          : await create.mutateAsync(body);
    } catch (err) {
      setSaving(false);
      if (err instanceof ApiError && err.details.length > 0) {
        setErrors(errorsFromDetails(err.details, values));
        focusFirstError();
      } else {
        toast.error(errorMessage(err));
      }
      return;
    }

    const failures: string[] = [];
    for (const fileId of removedIds) {
      try {
        await api.deleteFile(saved.id, fileId);
      } catch (err) {
        failures.push(errorMessage(err));
      }
    }
    for (const [index, file] of pending.entries()) {
      setProgress({ index: index + 1, total: pending.length, fraction: 0, name: file.name });
      try {
        await uploadFile(
          saved.id,
          file.kind,
          file.blob,
          file.name,
          (fraction) => setProgress((p) => p && { ...p, fraction }),
          file.stats,
        );
      } catch (err) {
        failures.push(t.form.fileFailed(file.name, errorMessage(err)));
      }
    }
    setProgress(null);
    if (removedIds.size > 0 || pending.length > 0) await refreshJob(saved.id);
    setSaving(false);

    if (failures.length > 0) {
      toast.error(t.form.partialSave(failures.join(' · ')));
    } else if (mode === 'create') {
      toast.success(t.form.submitted(positionText(saved, undefined, t)));
    } else {
      toast.success(t.form.changesSaved);
    }

    if (mode === 'create') void navigate(`/job/${saved.id}`, { replace: true });
    else if (location.key !== 'default') void navigate(-1);
    else void navigate(`/job/${saved.id}`, { replace: true });
  }

  const is3d = values.printer === '3d';
  const busy = saving || progress !== null;
  const volumeCm3 = totalVolume([
    ...volumesOfFiles((job?.files ?? []).filter((f) => !removedIds.has(f.id))),
    ...pending.map((f) => f.stats?.volumeCm3),
  ]);
  const quantity = Math.max(1, Number(values.quantity) || 1);
  const cost = useCostView(values, volumeCm3, quantity);
  // A new request: how many wait before it (app requests line up before those from the API).
  // Only for people who see their place in the queue (`queue.position`).
  const waiting =
    mode === 'create' && user && canSeeQueuePosition(user)
      ? (myJobs?.queues[values.printer].waiting ?? null)
      : null;
  const showSummary = waiting !== null || (is3d && (cost.estimate !== null || cost.price !== null));

  return (
    <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="space-y-6 px-4 pb-6 lg:px-6">
      <Section title={t.form.printer}>
        <div
          role="radiogroup"
          aria-label={t.form.printer}
          className={cn('grid gap-3', printers.length > 1 ? 'grid-cols-2' : 'grid-cols-1')}
        >
          {printers.map((printer) => {
            const Icon = PRINTER_ICONS[printer];
            const active = values.printer === printer;
            return (
              <button
                key={printer}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => set('printer', printer)}
                className={cn(
                  'card flex min-h-20 flex-col items-start gap-1 p-3 text-left transition',
                  active ? 'bg-accent-soft ring-[1.5px] ring-mark' : 'hover:bg-raised',
                )}
              >
                <span className="flex items-center gap-2 font-semibold">
                  <Icon className={cn('size-6', active && 'text-accent-ink')} aria-hidden />
                  {t.api.printer[printer]}
                </span>
                <span className="muted text-xs">{t.form.printerHints[printer]}</span>
              </button>
            );
          })}
        </div>
        {mode === 'edit' && job && job.printer !== values.printer && job.status === 'queued' && (
          <p className="text-sm text-warn">{t.form.printerSwitch}</p>
        )}
      </Section>

      <Section title={t.form.what}>
        <FormField label={t.form.title} error={errors.title}>
          {(props) => (
            <input
              {...props}
              className={cn('input', errors.title && 'input-invalid')}
              maxLength={120}
              placeholder={is3d ? t.form.titlePlaceholder3d : t.form.titlePlaceholderPaper}
              value={values.title}
              onChange={(e) => set('title', e.target.value)}
              enterKeyHint="next"
            />
          )}
        </FormField>
        <FormField
          label={t.form.description}
          error={errors.description}
          hint={is3d ? t.form.descriptionHint3d : t.form.descriptionHintPaper}
        >
          {(props) => (
            <textarea
              {...props}
              className={cn('input min-h-32 py-2.5', errors.description && 'input-invalid')}
              rows={5}
              maxLength={5000}
              value={values.description}
              onChange={(e) => set('description', e.target.value)}
            />
          )}
        </FormField>
      </Section>

      <Section title={t.form.details}>
        <FormField label={is3d ? t.form.quantity : t.form.copies} error={errors.quantity}>
          {(props) => (
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="btn btn-secondary btn-icon"
                aria-label={t.form.less}
                disabled={Number(values.quantity) <= 1}
                onClick={() => set('quantity', String(Math.max(1, (Number(values.quantity) || 1) - 1)))}
              >
                <Minus className="size-5" />
              </button>
              <input
                {...props}
                className={cn('input w-24 text-center tabular-nums', errors.quantity && 'input-invalid')}
                inputMode="numeric"
                value={values.quantity}
                onChange={(e) => set('quantity', e.target.value.replace(/[^\d]/g, ''))}
              />
              <button
                type="button"
                className="btn btn-secondary btn-icon"
                aria-label={t.form.more}
                disabled={Number(values.quantity) >= MAX_QUANTITY}
                onClick={() =>
                  set('quantity', String(Math.min(MAX_QUANTITY, (Number(values.quantity) || 0) + 1)))
                }
              >
                <Plus className="size-5" />
              </button>
            </div>
          )}
        </FormField>

        {/* Before the filament choice: it estimates weight and cost from the models. */}
        <div>
          <p className="label">{t.form.files}</p>
          <FilePicker
            printer={values.printer}
            pending={pending}
            onAdd={(files) => setPending((p) => [...p, ...files])}
            onRemove={(key) => setPending((p) => p.filter((f) => f.key !== key))}
            existing={job?.files}
            removedIds={removedIds}
            onToggleExisting={(fileId) =>
              setRemovedIds((ids) => {
                const next = new Set(ids);
                if (next.has(fileId)) next.delete(fileId);
                else next.add(fileId);
                return next;
              })
            }
            color={is3d ? values.color_hex || null : null}
            disabled={busy}
          />
        </div>

        {is3d ? (
          <FilamentSelector key={filamentKey} value={values} onChange={setFilament} />
        ) : (
          <>
            <FormField label={t.form.paperSize} error={errors.paper_size}>
              {(props) => (
                <>
                  <input
                    {...props}
                    className="input"
                    maxLength={30}
                    value={values.paper_size}
                    onChange={(e) => set('paper_size', e.target.value)}
                  />
                  <SuggestionChips
                    options={t.form.paperSizes}
                    value={values.paper_size}
                    onPick={(v) => set('paper_size', v)}
                    label={t.form.paperSizesLabel}
                  />
                </>
              )}
            </FormField>
            <div className="flex flex-wrap gap-2">
              <div role="radiogroup" aria-label={t.form.colorMode} className="flex gap-2">
                {COLOR_MODES.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={values.color_mode === mode}
                    className={cn('chip', values.color_mode === mode && 'chip-active')}
                    onClick={() => set('color_mode', mode)}
                  >
                    {t.api.colorMode[mode]}
                  </button>
                ))}
              </div>
              <button
                type="button"
                aria-pressed={values.duplex}
                className={cn('chip', values.duplex && 'chip-active')}
                onClick={() => set('duplex', !values.duplex)}
              >
                {t.form.duplex}
              </button>
            </div>
          </>
        )}

        <FormField label={t.form.neededBy} error={errors.needed_by} hint={t.form.neededByHint}>
          {(props) => (
            <div className="flex gap-2">
              <input
                {...props}
                type="date"
                className={cn('input', errors.needed_by && 'input-invalid')}
                min={mode === 'create' ? todayIso() : undefined}
                value={values.needed_by}
                onChange={(e) => set('needed_by', e.target.value)}
              />
              {values.needed_by && (
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  aria-label={t.form.removeNeededBy}
                  onClick={() => set('needed_by', '')}
                >
                  <X className="size-5" />
                </button>
              )}
            </div>
          )}
        </FormField>
      </Section>

      <Section title={t.form.links}>
        <p className="muted -mt-1 text-sm">{t.form.linksHint}</p>
        <div className="space-y-2">
          {values.links.map((link, index) => (
            <FormField
              key={index}
              label={<span className="sr-only">{t.form.link(index + 1)}</span>}
              error={errors[`links.${index}`]}
            >
              {(props) => (
                <div className="flex gap-2">
                  <input
                    {...props}
                    type="url"
                    inputMode="url"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    className={cn('input', errors[`links.${index}`] && 'input-invalid')}
                    placeholder="https://…"
                    value={link}
                    onChange={(e) => setLink(index, e.target.value)}
                  />
                  {(values.links.length > 1 || link !== '') && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
                      aria-label={t.form.removeLink(index + 1)}
                      onClick={() => removeLink(index)}
                    >
                      <X className="size-5" />
                    </button>
                  )}
                </div>
              )}
            </FormField>
          ))}
          {errors.links && <p className="field-error">{errors.links}</p>}
          {values.links.length < MAX_LINKS && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setValues((v) => ({ ...v, links: [...v.links, ''] }))}
            >
              {t.form.addLink}
            </button>
          )}
        </div>
      </Section>

      {is3d && cost.rows.length >= 2 && (
        <Section title={t.cost.title}>
          <CostComparison
            view={cost}
            quantity={quantity}
            onPick={(material) => {
              // Like the material buttons: no spool any more, and a spool's colour no longer fits.
              setFilament({
                material,
                spool_id: null,
                color_hex: '',
                ...(values.spool_id !== null ? { color: '' } : {}),
              });
              // The filament choice starts afresh with that material (leaves “Other” or the spool list).
              setFilamentKey((k) => k + 1);
            }}
          />
        </Section>
      )}

      <div className="sticky bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom))] z-10 -mx-4 border-t border-stone-200 bg-stone-100/95 px-4 py-3 backdrop-blur-md lg:static lg:mx-0 lg:border-0 lg:bg-transparent lg:px-0 lg:backdrop-blur-none dark:border-stone-800 dark:bg-stone-950/95 dark:lg:bg-transparent">
        {progress && (
          <div className="mb-2" role="status">
            <p className="mb-1 truncate text-sm font-medium">
              {t.form.uploading(
                progress.index,
                progress.total,
                progress.name,
                Math.round(progress.fraction * 100),
              )}
            </p>
            <div className="layer-bar">
              <i
                className="transition-[width]"
                style={{ width: `${Math.round(progress.fraction * 100)}%` }}
              />
            </div>
          </div>
        )}
        <div className="flex items-center gap-3">
          {showSummary && <CostSummary view={is3d ? cost : null} waiting={waiting} />}
          <button
            type="submit"
            className={cn('btn btn-primary', showSummary ? 'shrink-0' : 'w-full')}
            disabled={busy || !online}
            title={online ? undefined : t.common.offlineHint}
          >
            {busy && <LoaderCircle className="size-5 animate-spin" aria-hidden />}
            {busy ? t.form.saving : mode === 'create' ? t.form.submit : t.form.saveChanges}
          </button>
        </div>
      </div>
    </form>
  );
}

export function JobFormPage({ mode }: { mode: 'create' | 'edit' }) {
  const t = useT();
  const params = useParams();
  const id = mode === 'edit' ? Number(params.id) : 0;
  const user = useCurrentUser();
  const { data: job, isPending, isError, error, refetch } = useJob(id);
  const back = mode === 'edit' ? `/job/${params.id}` : '/';
  const title = mode === 'create' ? t.form.newTitle : t.form.editTitle;

  let content: ReactNode;
  if (mode === 'create')
    content =
      user && !canRequestAny(user) ? (
        <div className="px-4 lg:px-6">
          <EmptyState icon={Ban} title={t.form.noPrinterTitle}>
            {t.form.noPrinterText}
          </EmptyState>
        </div>
      ) : (
        <JobForm mode="create" />
      );
  else if (isPending)
    content = <div className="card mx-3 h-64 animate-pulse lg:mx-6" aria-label={t.common.loading} />;
  else if (isError && !job) content = <ErrorState error={error} onRetry={() => void refetch()} />;
  else if (!job || !user) content = null;
  else if (!canEditJob(user, job))
    content = (
      <EmptyState
        icon={FileQuestion}
        title={t.form.lockedTitle}
        action={
          <Link to={`/job/${job.id}`} className="btn btn-secondary">
            {t.form.toJob}
          </Link>
        }
      >
        {t.form.lockedText}
      </EmptyState>
    );
  else content = <JobForm key={job.id} mode="edit" job={job} />;

  return (
    <div className="max-w-2xl">
      <title>{`${title} · ${appName()}`}</title>
      <PageHeader title={title} subtitle={job && mode === 'edit' ? job.title : undefined} back={back} />
      {content}
    </div>
  );
}
