// The slicings of a request on its page (slicing for users). For its owner: per model file the latest slicing –
// under way, failed or its result with time, grams and the filament's cost – and the way to the slicing page. For
// an admin: a result the requester sliced, with the way to the queue where it waits on hold
// (releasing it, its pre-flight and the plate's confirmation happen there, never here) and "Discard".

import { Layers } from 'lucide-react';
import { Link } from 'react-router';
import { SLICING_LAYOUT_WARNINGS } from '../../shared/slicing';
import { isOpenSlicing, SLICED_BY_ADMIN, type UserSlicing } from '../../shared/userSlicing';
import { useDiscardUserSlicing, useUserSlicings } from '../api/userSlicing';
import { useT } from '../i18n';
import { OthersLine } from './slicing/OthersLine';
import { profileTextsOfName } from './slicing/ProfilePicker';
import { cn } from '../lib/cn';
import { formatEuro, formatMinutes, formatNumber } from '../lib/format';
import { toast } from '../lib/toast';

const LED: Record<UserSlicing['status'], string> = {
  requested: 'led-queued',
  waiting: 'led-queued',
  fetching: 'led-printing led-live',
  slicing: 'led-printing led-live',
  importing: 'led-printing led-live',
  done: 'led-done',
  failed: 'led-rejected',
  cancelled: 'led-picked_up',
  discarded: 'led-picked_up',
};

/** Per file, and plate of a project, the slicing to show: the newest under way or current result, else the newest
 * that failed. */
export function latestPerFile(slicings: readonly UserSlicing[]): UserSlicing[] {
  const shown = new Map<string, UserSlicing>();
  for (const slicing of slicings) {
    const key = `${slicing.file_id}/${slicing.plate}`;
    if (shown.has(key)) continue;
    if (isOpenSlicing(slicing.status) || slicing.current || slicing.status === 'failed') {
      shown.set(key, slicing);
    }
  }
  return [...shown.values()];
}

/** The file, and which plate of the project. */
function ModelName({ slicing, filename }: { slicing: UserSlicing; filename?: string }) {
  const t = useT();
  return (
    <>
      {slicing.plate !== null && `${t.slicing.project.plates.plate(formatNumber(slicing.plate))} · `}
      {filename ?? slicing.filename ?? `#${slicing.file_id}`}
    </>
  );
}

function Figures({ slicing }: { slicing: UserSlicing }) {
  const t = useT();
  const r = slicing.result;
  if (!r || r.print_time_seconds == null || r.filament_grams == null) return null;
  return (
    <span className="figure muted block text-xs">
      {(slicing.copies > 1 || slicing.others.length > 0) && `${t.slicing.check.copies(slicing.copies)} · `}
      {t.userSlicing.card.stats(
        formatMinutes(r.print_time_seconds / 60),
        formatNumber(Math.round(r.filament_grams * 10) / 10),
      )}
      {slicing.cost_eur !== null && ` · ${formatEuro(slicing.cost_eur)}`}
    </span>
  );
}

interface OwnerProps {
  requestId: number;
  /** The waiting request's models that can be sliced; an empty list shows nothing but results. */
  sliceable: { id: number; filename: string }[];
}

/** The owner's card: their slicings, and a hint while nothing is sliced yet. */
export function OwnerSlicingCard({ requestId, sliceable }: OwnerProps) {
  const t = useT();
  const u = t.userSlicing;
  const { data } = useUserSlicings(requestId);
  const shown = latestPerFile(data?.slicings ?? []);
  if (shown.length === 0 && sliceable.length === 0) return null;
  return (
    <section className="space-y-2">
      <h2 className="section-title">{u.card.title}</h2>
      {shown.length === 0 ? (
        <div className="card flex items-start gap-3 p-4">
          <Layers className="mt-0.5 size-5 shrink-0 text-accent-ink" aria-hidden />
          <p className="text-sm">{u.card.none}</p>
        </div>
      ) : (
        <ul className="card divide-y divide-line">
          {shown.map((slicing) => {
            // No fault: an admin was there first.
            const byAdmin = slicing.status === 'failed' && slicing.error?.code === SLICED_BY_ADMIN;
            // The slicing itself knows the name only with its result.
            const filename = slicing.filename ?? sliceable.find((f) => f.id === slicing.file_id)?.filename;
            return (
              <li key={slicing.id}>
                <Link
                  to={`/job/${requestId}/slice/${slicing.file_id}${slicing.plate === null ? '' : `?plate=${slicing.plate}`}`}
                  className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-raised"
                >
                  <span className={cn('led shrink-0', byAdmin ? 'led-picked_up' : LED[slicing.status])}>
                    {byAdmin ? u.slicedByAdmin.state : u.card.status[slicing.status]}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">
                      <ModelName slicing={slicing} filename={filename} />
                    </span>
                    <Figures slicing={slicing} />
                    <OthersLine others={slicing.others} />
                    {slicing.outdated && (
                      <span className="block text-xs text-warn">{u.check.outdated[slicing.outdated]}</span>
                    )}
                  </span>
                  <span aria-hidden className="muted text-lg">
                    ›
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** From the admin's card the way leads to the release: what lies differently than in the project is said before it, with
 * the way to the preview. */
function LayoutWarnings({ slicing }: { slicing: UserSlicing }) {
  const t = useT();
  const warnings = slicing.warnings.filter(({ code }) => SLICING_LAYOUT_WARNINGS.includes(code));
  if (warnings.length === 0) return null;
  const plate = slicing.plate === null ? '' : `?plate=${slicing.plate}`;
  return (
    <div className="space-y-1 rounded-field bg-warn-soft p-3 text-[13px] text-warn">
      {warnings.map(({ code, message }) => (
        <p key={code}>{message}</p>
      ))}
      <Link
        to={`/admin/job/${slicing.request_id}/slice/${slicing.file_id}${plate}`}
        className="inline-block font-semibold underline underline-offset-2"
      >
        {t.slicing.project.plates.showResult}
      </Link>
    </div>
  );
}

/** The admin's card: the results the requester sliced that wait on hold to be printed. */
export function AdminSlicedCard({ requestId, ownerId }: { requestId: number; ownerId: number }) {
  const t = useT();
  const a = t.userSlicing.admin;
  const { data } = useUserSlicings(requestId);
  const discard = useDiscardUserSlicing(requestId);
  const ready = (data?.slicings ?? []).filter((s) => s.current && s.user_id === ownerId && s.job_id !== null);
  if (ready.length === 0) return null;
  return (
    <section className="card space-y-3 border-ok/60 p-4" aria-label={a.title}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="led led-done">{a.ready}</span>
        <h2 className="text-[15px] font-semibold">{a.title}</h2>
      </div>
      <ul className="space-y-2">
        {ready.map((slicing) => (
          <li key={slicing.id} className="space-y-2">
            <div className="flex items-center gap-3">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">
                  <ModelName slicing={slicing} />
                  {slicing.profile && (
                    <span className="muted font-normal">
                      {' '}
                      · {profileTextsOfName(slicing.profile, t).title}
                    </span>
                  )}
                </span>
                <Figures slicing={slicing} />
                <OthersLine others={slicing.others} />
                {slicing.outdated && (
                  <span className="block text-xs text-warn">
                    {a.outdated} · {t.userSlicing.check.outdated[slicing.outdated]}
                  </span>
                )}
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm shrink-0"
                disabled={discard.isPending}
                onClick={() =>
                  discard.mutate(slicing.id, {
                    onSuccess: () => toast.success(t.userSlicing.check.discarded),
                    onError: (error) => toast.error(error.message),
                  })
                }
              >
                {a.discard}
              </button>
            </div>
            <LayoutWarnings slicing={slicing} />
          </li>
        ))}
      </ul>
      <p className="muted text-[13px]">{a.hint}</p>
      <Link to="/admin/printer?tab=queue" className="btn btn-primary w-full">
        {a.print}
      </Link>
    </section>
  );
}
