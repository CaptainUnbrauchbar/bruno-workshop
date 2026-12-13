// Auftrag einreichen oder bearbeiten. Ablauf beim Speichern: Auftrag anlegen/ändern → markierte Dateien
// entfernen → neue Dateien nacheinander hochladen (mit Fortschritt). Geht eine Datei schief, bleibt der Auftrag
// gespeichert und die Meldung nennt die Datei.

import { FileQuestion, LoaderCircle, Minus, Plus, Send, X } from 'lucide-react';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  COLOR_MODES,
  COLOR_MODE_LABELS,
  MAX_LINKS,
  MAX_QUANTITY,
  PAPER_SIZES,
  PRINTERS,
  PRINTER_LABELS,
  canEditJob,
  type Printer,
} from '../../shared/jobs';
import type { Job } from '../../shared/schemas';
import { ApiError, api, errorMessage, uploadFile } from '../api/client';
import { useCreateJob, useCurrentUser, useJob, useRefreshJob, useUpdateJob } from '../api/queries';
import { EmptyState } from '../components/EmptyState';
import { FilamentSelector, type FilamentValue } from '../components/FilamentSelector';
import type { PendingFile } from '../components/FilePicker';
import { FilePicker } from '../components/FilePicker';
import { FormField, SuggestionChips } from '../components/FormField';
import { PRINTER_ICONS } from '../components/JobBadges';
import { PageHeader } from '../components/PageHeader';
import { ErrorState } from '../components/QueryState';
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
import { OFFLINE_HINT, useOnline } from '../lib/online';
import { toast } from '../lib/toast';
import { APP_NAME } from '../lib/appConfig';

const PRINTER_HINTS: Record<Printer, string> = {
  '3d': 'Teile, Halter, Ersatzteile …',
  paper: 'Dokumente, Fotos, Tickets …',
};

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
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const online = useOnline();
  const initialPrinter: Printer = params.get('printer') === 'paper' ? 'paper' : '3d';
  const [values, setValues] = useState<JobFormValues>(() =>
    job ? formFromJob(job) : emptyForm(initialPrinter),
  );
  const [errors, setErrors] = useState<FormErrors>({});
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
      // Fehler der Link-Zeilen hängen am Index; nach dem Entfernen neu prüfen lassen.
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
    const { body, errors: found } = buildJobBody(values);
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
        failures.push(`„${file.name}“: ${errorMessage(err)}`);
      }
    }
    setProgress(null);
    if (removedIds.size > 0 || pending.length > 0) await refreshJob(saved.id);
    setSaving(false);

    if (failures.length > 0) {
      toast.error(`Gespeichert, aber nicht alle Dateien: ${failures.join(' · ')}`);
    } else if (mode === 'create') {
      toast.success(`Auftrag eingereicht – ${positionText(saved, undefined)}.`);
    } else {
      toast.success('Änderungen gespeichert.');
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

  return (
    <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="space-y-6 px-4 pb-6 lg:px-6">
      <Section title="Drucker">
        <div role="radiogroup" aria-label="Drucker" className="grid grid-cols-2 gap-3">
          {PRINTERS.map((printer) => {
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
                  active
                    ? 'ring-2 ring-accent-400 dark:ring-accent-400'
                    : 'hover:bg-stone-50 dark:hover:bg-stone-800/40',
                )}
              >
                <span className="flex items-center gap-2 font-semibold">
                  <Icon
                    className={cn('size-5', active && 'text-accent-600 dark:text-accent-400')}
                    aria-hidden
                  />
                  {PRINTER_LABELS[printer]}
                </span>
                <span className="muted text-xs">{PRINTER_HINTS[printer]}</span>
              </button>
            );
          })}
        </div>
        {mode === 'edit' && job && job.printer !== values.printer && job.status === 'queued' && (
          <p className="text-sm text-amber-700 dark:text-amber-400">
            Beim Wechsel des Druckers kommt der Auftrag ans Ende der anderen Warteschlange.
          </p>
        )}
      </Section>

      <Section title="Was soll gedruckt werden?">
        <FormField label="Titel" error={errors.title}>
          {(props) => (
            <input
              {...props}
              className={cn('input', errors.title && 'input-invalid')}
              maxLength={120}
              placeholder={is3d ? 'z. B. Halterung für Fahrradlicht' : 'z. B. Bewerbungsunterlagen'}
              value={values.title}
              onChange={(e) => set('title', e.target.value)}
              enterKeyHint="next"
            />
          )}
        </FormField>
        <FormField
          label="Beschreibung"
          error={errors.description}
          hint={
            is3d
              ? 'Wofür ist das Teil, welche Maße, worauf kommt es an? Je genauer, desto weniger Rückfragen.'
              : 'Welche Seiten, wie viele Exemplare, besondere Wünsche?'
          }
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

      <Section title="Details">
        <FormField label={is3d ? 'Anzahl' : 'Kopien'} error={errors.quantity}>
          {(props) => (
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="btn btn-secondary btn-icon"
                aria-label="Eins weniger"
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
                aria-label="Eins mehr"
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

        {/* Vor der Filamentauswahl: Aus den Modellen schätzt sie Gewicht und Kosten. */}
        <div>
          <p className="label">Dateien (optional)</p>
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
          <FilamentSelector
            value={values}
            onChange={setFilament}
            volumeCm3={volumeCm3}
            quantity={Math.max(1, Number(values.quantity) || 1)}
          />
        ) : (
          <>
            <FormField label="Format" error={errors.paper_size}>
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
                    options={PAPER_SIZES}
                    value={values.paper_size}
                    onPick={(v) => set('paper_size', v)}
                    label="Formate"
                  />
                </>
              )}
            </FormField>
            <div className="flex flex-wrap gap-2">
              <div role="radiogroup" aria-label="Farbe" className="flex gap-2">
                {COLOR_MODES.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={values.color_mode === mode}
                    className={cn('chip', values.color_mode === mode && 'chip-active')}
                    onClick={() => set('color_mode', mode)}
                  >
                    {COLOR_MODE_LABELS[mode]}
                  </button>
                ))}
              </div>
              <button
                type="button"
                aria-pressed={values.duplex}
                className={cn('chip', values.duplex && 'chip-active')}
                onClick={() => set('duplex', !values.duplex)}
              >
                Beidseitig
              </button>
            </div>
          </>
        )}

        <FormField
          label="Wunschtermin (optional)"
          error={errors.needed_by}
          hint="Bis wann brauchst du es spätestens?"
        >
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
                  aria-label="Wunschtermin entfernen"
                  onClick={() => set('needed_by', '')}
                >
                  <X className="size-5" />
                </button>
              )}
            </div>
          )}
        </FormField>
      </Section>

      <Section title="Links (optional)">
        <p className="muted -mt-1 text-sm">z. B. zum Modell auf Printables, MakerWorld oder Thingiverse.</p>
        <div className="space-y-2">
          {values.links.map((link, index) => (
            <FormField
              key={index}
              label={<span className="sr-only">Link {index + 1}</span>}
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
                      aria-label={`Link ${index + 1} entfernen`}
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
              <Plus className="size-4" aria-hidden />
              Weiteren Link
            </button>
          )}
        </div>
      </Section>

      <div className="sticky bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom))] z-10 -mx-4 border-t border-stone-200 bg-stone-100/95 px-4 py-3 backdrop-blur-md lg:static lg:mx-0 lg:border-0 lg:bg-transparent lg:px-0 lg:backdrop-blur-none dark:border-stone-800 dark:bg-stone-950/95 dark:lg:bg-transparent">
        {progress && (
          <div className="mb-2" role="status">
            <p className="mb-1 truncate text-sm font-medium">
              Lade Datei {progress.index} von {progress.total} hoch: {progress.name} –{' '}
              {Math.round(progress.fraction * 100)} %
            </p>
            <div className="h-2 overflow-hidden rounded-full bg-stone-200 dark:bg-stone-800">
              <div
                className="h-full rounded-full bg-accent-400 transition-[width]"
                style={{ width: `${Math.round(progress.fraction * 100)}%` }}
              />
            </div>
          </div>
        )}
        <button
          type="submit"
          className="btn btn-primary w-full"
          disabled={busy || !online}
          title={online ? undefined : OFFLINE_HINT}
        >
          {busy ? (
            <LoaderCircle className="size-5 animate-spin" aria-hidden />
          ) : (
            <Send className="size-5" aria-hidden />
          )}
          {busy ? 'Speichere …' : mode === 'create' ? 'Auftrag einreichen' : 'Änderungen speichern'}
        </button>
      </div>
    </form>
  );
}

export function JobFormPage({ mode }: { mode: 'create' | 'edit' }) {
  const params = useParams();
  const id = mode === 'edit' ? Number(params.id) : 0;
  const user = useCurrentUser();
  const { data: job, isPending, isError, error, refetch } = useJob(id);
  const back = mode === 'edit' ? `/job/${params.id}` : '/';
  const title = mode === 'create' ? 'Neuer Auftrag' : 'Auftrag bearbeiten';

  let content: ReactNode;
  if (mode === 'create') content = <JobForm mode="create" />;
  else if (isPending) content = <div className="card mx-3 h-64 animate-pulse lg:mx-6" aria-label="Lade …" />;
  else if (isError && !job) content = <ErrorState error={error} onRetry={() => void refetch()} />;
  else if (!job || !user) content = null;
  else if (!canEditJob(user, job))
    content = (
      <EmptyState
        icon={FileQuestion}
        title="Nicht mehr änderbar"
        action={
          <Link to={`/job/${job.id}`} className="btn btn-secondary">
            Zum Auftrag
          </Link>
        }
      >
        Der Auftrag wartet nicht mehr in der Schlange. Wenn sich etwas ändern soll, schreib dem Admin im
        Verlauf des Auftrags.
      </EmptyState>
    );
  else content = <JobForm key={job.id} mode="edit" job={job} />;

  return (
    <div className="mx-auto max-w-2xl">
      <title>{`${title} · ${APP_NAME}`}</title>
      <PageHeader title={title} subtitle={job && mode === 'edit' ? job.title : undefined} back={back} />
      {content}
    </div>
  );
}
