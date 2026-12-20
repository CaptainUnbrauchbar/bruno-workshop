// The sheet of one slot (AP-33, admins): what the printer reports, the assigned spool with a link to the inventory,
// the hints (not read yet, unknown Bambu spool), and the actions – assign a spool from the bridge's copy (the bridge
// writes the slot, the printer confirms it, the bridge selects the K profile), link a spool to an unknown original
// Bambu spool (the bridge then assigns it by itself), remove the assignment (the external holder, which has no
// sensor, is reset to empty at the printer too). Whether a slot may take a spool is
// checked here first (lib/slots.ts, the bridge's own rules); the bridge decides, and its refusal shows as it words it.

import { LoaderCircle, Search } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type {
  BridgeSlot,
  BridgeSlotAssignResult,
  BridgeSpool,
  PrinterSnapshot,
} from '../../../shared/bridge';
import { describeBridgeError } from '../../api/bridge';
import { useBridgeSlotActions, useBridgeSpools } from '../../api/bridgeQueries';
import { useSpoolWeights } from '../../api/inventory/queries';
import { useLanguage, useT } from '../../i18n';
import type { BridgeSettings } from '../../lib/bridge';
import { bridgeActionErrorMessage } from '../../lib/bridgeQueue';
import { cn } from '../../lib/cn';
import { formatNumber, formatRelative } from '../../lib/format';
import {
  assignProgress,
  findSlot,
  gramsText,
  isAlreadyLinked,
  isSlotsAwaitedError,
  slotKey,
  reportedFacts,
  sourceText,
  kProfileOutcome,
  linkChoices,
  showsSpool,
  slotAssignBlock,
  slotLabel,
  slotMode,
  slotReleaseAction,
  slotSpoolView,
  snapshotTray,
  spoolChoices,
  swatchColor,
  type SpoolChoice,
  type StepState,
  withInventoryWeight,
} from '../../lib/slots';
import { toast } from '../../lib/toast';
import { BottomSheet } from '../BottomSheet';
import { SlotFeedSection } from './SlotFeedSection';
import { SpoolSwatch } from './SpoolSwatch';

type View = 'overview' | 'pick' | 'link' | 'progress' | 'remove';

const parseKey = (key: string) => {
  const [ams, tray] = key.split('/');
  return { ams_id: Number(ams), tray_id: Number(tray) };
};

interface Progress {
  /** The slot it runs for (`ams_id/tray_id`). */
  key: string;
  spool: BridgeSpool;
  bambu: boolean;
  startedAt: number;
  /** The slot showed the spool's values before the write: the snapshot cannot confirm it then. */
  matchedAtStart: boolean;
  confirmed: boolean;
  result: BridgeSlotAssignResult | null;
  error: unknown;
}

const STEP_LED: Record<StepState, string> = {
  waiting: 'led-picked_up',
  running: 'led-printing led-live',
  done: 'led-done',
  failed: 'led-rejected',
};

function Notice({ tone, children }: { tone: 'warn' | 'bad' | 'plain'; children: ReactNode }) {
  return (
    <div
      className={cn(
        'rounded-field px-3 py-2.5 text-sm text-ink',
        tone === 'warn' && 'border border-warn/40 bg-warn-soft',
        tone === 'bad' && 'border border-bad/40 bg-bad-soft',
        tone === 'plain' && 'bg-sunk inset-ring inset-ring-line',
      )}
    >
      {children}
    </div>
  );
}

function SpoolFacts({ spool }: { spool: BridgeSpool }) {
  const t = useT();
  const lang = useLanguage();
  const facts = [spool.material, spool.maker].filter(Boolean).join(' · ');
  return (
    <span className="muted truncate text-xs">
      {facts}
      {facts && ' · '}
      <span className="figure">{gramsText(spool, t, lang)}</span>
    </span>
  );
}

function SpoolRow({
  choice,
  selected,
  link,
  onSelect,
}: {
  choice: SpoolChoice;
  selected: boolean;
  link: boolean;
  onSelect: () => void;
}) {
  const t = useT();
  const s = t.slots;
  const { spool } = choice;
  const color = swatchColor(spool.color_hex);
  const marks = [
    choice.current ? s.current : null,
    choice.inSlot ? (link ? s.inSlotLink : s.inSlot)(slotLabel(choice.inSlot, t)) : null,
    link && spool.bambu_tray_uuid ? s.hasBambuId : null,
    choice.sameMaterial ? s.sameMaterial : null,
  ].filter((mark): mark is string => mark !== null);
  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className={cn(
          'flex min-h-14 w-full min-w-0 items-center gap-3 rounded-field px-3 py-2 text-left transition',
          selected
            ? 'border-[1.5px] border-mark bg-accent-soft'
            : 'border border-line bg-surface hover:bg-raised',
        )}
      >
        <SpoolSwatch
          color={color}
          empty={false}
          label={color ? t.printer.color(color) : t.printer.colorUnknown}
          className="size-8"
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate font-medium">{spool.name}</span>
          <SpoolFacts spool={spool} />
          {marks.length > 0 && (
            <span className={cn('truncate text-xs', selected ? 'text-accent-ink' : 'muted')}>
              {marks.join(' · ')}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

function ReportedLine({ slot }: { slot: BridgeSlot }) {
  const t = useT();
  const lang = useLanguage();
  const facts = reportedFacts(slot, t, lang);
  if (facts === null) return <span className="text-xs">{t.slots.reportedNothing}</span>;
  return (
    <span className="text-xs">
      {t.slots.reportedLabel}: <span className="figure">{facts}</span>
    </span>
  );
}

export function SlotSheet({
  address,
  slots,
  stale = null,
  snapshot,
  settings,
  revision,
  onClose,
}: {
  /** The slot to show; `null` closes the sheet. */
  address: { ams_id: number; tray_id: number } | null;
  slots: readonly BridgeSlot[] | undefined;
  /** The slot values are not the printer's now (why and since when): no assigning or linking until they are. */
  stale?: string | null;
  snapshot: PrinterSnapshot;
  settings: BridgeSettings;
  revision: number;
  onClose: () => void;
}) {
  const t = useT();
  const lang = useLanguage();
  const s = t.slots;
  const origin = window.location.origin;
  const slot = address ? findSlot(slots, address) : undefined;
  const open = address !== null && slot !== undefined;

  const [view, setView] = useState<View>('overview');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [linkError, setLinkError] = useState<unknown>(null);
  const [removeError, setRemoveError] = useState<unknown>(null);
  const [, setTick] = useState(0);

  const actions = useBridgeSlotActions(settings, revision);
  const spools = useBridgeSpools(settings, revision, open && (view === 'pick' || view === 'link'));
  // The grams of the picker's spools from the inventory, as the slots' (PrinterPage).
  const weights = useSpoolWeights(open);

  // A new slot (or the sheet opened again) starts at the overview; a running assignment goes on in the background.
  const key = address ? `${address.ams_id}/${address.tray_id}` : null;
  const openRef = useRef(open);
  const progressRef = useRef(progress);
  useEffect(() => {
    openRef.current = open;
    progressRef.current = progress;
  });
  useEffect(() => {
    const old = progressRef.current;
    const stillRunning = old !== null && old.result === null && old.error === null;
    setView(stillRunning && old.key === key ? 'progress' : 'overview');
    setQuery('');
    setSelected(null);
    setLinkError(null);
    setRemoveError(null);
    if (!stillRunning) setProgress(null);
  }, [key]);

  // The printer's confirmation of the write: the live snapshot shows the spool's values in the slot.
  const tray = progress ? snapshotTray(snapshot, parseKey(progress.key)) : null;
  const running = progress !== null && progress.result === null && progress.error === null;
  useEffect(() => {
    if (!running || !progress || progress.bambu || progress.confirmed || progress.matchedAtStart) return;
    if (showsSpool(tray, progress.spool)) setProgress({ ...progress, confirmed: true });
  }, [running, progress, tray]);

  // The seconds while it runs.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [running]);

  if (!address) return null;
  const label = slotLabel(address, t);
  const title = slot?.external ? s.sheetTitleExternal : s.sheetTitle(label);

  const startAssign = (spool: BridgeSpool) => {
    if (!slot) return;
    const bambu = slotMode(slot) === 'bambu';
    const address = { ams_id: slot.ams_id, tray_id: slot.tray_id };
    const started: Progress = {
      key: slotKey(address),
      spool,
      bambu,
      startedAt: Date.now(),
      matchedAtStart: showsSpool(snapshotTray(snapshot, address), spool),
      confirmed: false,
      result: null,
      error: null,
    };
    setProgress(started);
    setView('progress');
    actions.assign.mutate(
      { slot: address, spoolId: spool.id },
      {
        onSuccess: (result) => {
          setProgress((old) => (old?.startedAt === started.startedAt ? { ...old, result } : old));
          if (!openRef.current) toast.success(s.assigned(spool.name, label));
        },
        onError: (error) => {
          setProgress((old) => (old?.startedAt === started.startedAt ? { ...old, error } : old));
        },
      },
    );
  };

  const startLink = (spool: BridgeSpool, replace: boolean) => {
    const uuid = slot?.reported?.tray_uuid;
    if (!uuid) return;
    setLinkError(null);
    actions.link.mutate(
      { spoolId: spool.id, trayUuid: uuid, replace },
      {
        onSuccess: (linked) => {
          toast.success(s.linked(linked.name, label));
          setSelected(null);
          setView('overview');
        },
        onError: (error) => setLinkError(error),
      },
    );
  };

  // No assignment, but the external holder reports a filament: "Clear holder" resets only the printer's setting.
  const holderOnly = slot !== undefined && slotReleaseAction(slot) === 'clearHolder';
  const remove = () => {
    if (!slot) return;
    setRemoveError(null);
    actions.release.mutate(
      { ams_id: slot.ams_id, tray_id: slot.tray_id },
      {
        onSuccess: (result) => {
          // A printer that still shows the external holder's filament is said by the mutation itself.
          const reset = result.printer_reset?.status;
          if (reset !== 'not_confirmed' && reset !== 'not_sent') {
            toast.success(holderOnly ? s.cleared : s.removed(label));
          }
          setView('overview');
        },
        onError: (error) => setRemoveError(error),
      },
    );
  };

  let body: ReactNode = null;
  let footer: ReactNode = null;

  if (slot && view === 'overview') {
    const spoolView = slotSpoolView(slot);
    const block = slotAssignBlock(slot);
    const spool = spoolView.spool;
    const assignment = slot.assignment;
    const primaryLabel = slot.unknown_bambu_spool
      ? s.actions.link
      : assignment
        ? s.actions.change
        : s.actions.assign;
    const color = swatchColor(spool?.color_hex);
    body = (
      <div className="flex flex-col gap-4">
        <section className="flex flex-col gap-2">
          <h3 className="lbl">{s.spoolLabel}</h3>
          {spool ? (
            <div className="flex items-center gap-3">
              <SpoolSwatch
                color={color}
                empty={false}
                label={color ? t.printer.color(color) : t.printer.colorUnknown}
                className="size-10"
              />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate font-semibold">{spool.name}</span>
                <SpoolFacts spool={spool} />
                {assignment && (
                  <span className="muted text-xs">
                    {sourceText(assignment.source, t)} ·{' '}
                    {s.assignedSince(formatRelative(assignment.assigned_at))}
                  </span>
                )}
              </div>
              <Link to={`/item/${spool.id}`} className="btn btn-ghost btn-sm shrink-0">
                {s.openInInventory}
              </Link>
            </div>
          ) : spoolView.missingSpoolId !== null ? (
            <p className="muted text-sm">{s.missingSpoolText(String(spoolView.missingSpoolId))}</p>
          ) : (
            <p className="muted text-sm">{s.noneAssigned}</p>
          )}
        </section>
        {stale && <Notice tone="plain">{stale}</Notice>}
        {spoolView.hint === 'unverified' && <Notice tone="warn">{s.unverifiedText}</Notice>}
        {slot.unknown_bambu_spool && <Notice tone="plain">{s.unknownBambuText}</Notice>}
        {block && !stale && <p className="muted text-sm">{s.block[block]}</p>}
        {removeError !== null && (
          <Notice tone="bad">{bridgeActionErrorMessage(removeError, t, origin)}</Notice>
        )}
        {/* Load or unload this slot (AP-42); not while the slot values are not the printer's now. */}
        {!slot.external && !stale && (
          <SlotFeedSection slot={slot} snapshot={snapshot} settings={settings} revision={revision} />
        )}
      </div>
    );
    footer = (
      <>
        {assignment ? (
          <button type="button" className="btn btn-danger-line flex-1" onClick={() => setView('remove')}>
            {s.actions.remove}
          </button>
        ) : (
          holderOnly && (
            <button type="button" className="btn btn-secondary flex-1" onClick={() => setView('remove')}>
              {s.actions.clearHolder}
            </button>
          )
        )}
        <button
          type="button"
          className="btn btn-primary flex-1"
          disabled={block !== null || running || stale !== null}
          onClick={() => {
            setQuery('');
            setSelected(null);
            setLinkError(null);
            setView(slot.unknown_bambu_spool ? 'link' : 'pick');
          }}
        >
          {primaryLabel}
        </button>
      </>
    );
  } else if (slot && (view === 'pick' || view === 'link')) {
    const link = view === 'link';
    const all = (spools.data?.spools ?? []).map((spool) => withInventoryWeight(spool, weights));
    const choices = link
      ? linkChoices(all, slot, slots, query, lang)
      : spoolChoices(all, slot, slots, query, lang);
    const bambu = slotMode(slot) === 'bambu';
    const chosen = choices.find((choice) => choice.spool.id === selected) ?? null;
    const pending = actions.link.isPending;
    body = (
      <div className="flex flex-col gap-3">
        <p className="muted text-sm">{link ? s.linkHint : bambu ? s.pickHintBambu : s.pickHint}</p>
        <label className="relative block">
          <span className="sr-only">{s.searchLabel}</span>
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <input
            type="search"
            className="input pl-9"
            value={query}
            placeholder={s.searchPlaceholder}
            onChange={(event) => setQuery(event.target.value)}
            data-autofocus
          />
        </label>
        {spools.data && (
          <span className="lbl">
            {spools.data.synced_at ? s.copyFrom(formatRelative(spools.data.synced_at)) : s.copyNever}
          </span>
        )}
        {spools.isPending ? (
          <p className="muted flex items-center gap-2 text-sm" role="status">
            <LoaderCircle className="size-4 animate-spin" aria-hidden />
            {s.spoolsLoading}
          </p>
        ) : spools.error ? (
          <Notice tone="bad">{describeBridgeError(spools.error, t, origin).title}</Notice>
        ) : choices.length === 0 ? (
          !link && bambu && query.trim() === '' ? (
            <div className="flex flex-col items-start gap-2">
              <p className="muted text-sm">{s.noBambuMatch}</p>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setSelected(null);
                  setView('link');
                }}
              >
                {s.noBambuMatchAction}
              </button>
            </div>
          ) : (
            <p className="muted text-sm">{all.length === 0 ? s.spoolsEmpty : s.spoolsNoMatch}</p>
          )
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {choices.map((choice) => (
              <SpoolRow
                key={choice.spool.id}
                choice={choice}
                link={link}
                selected={choice.spool.id === selected}
                onSelect={() => {
                  setLinkError(null);
                  setSelected(choice.spool.id);
                }}
              />
            ))}
          </ul>
        )}
        {stale && <Notice tone="plain">{stale}</Notice>}
        {link && linkError !== null && (
          <Notice tone="bad">
            <span className="flex flex-col items-start gap-2">
              {bridgeActionErrorMessage(linkError, t, origin)}
              {isAlreadyLinked(linkError) && chosen && (
                <button
                  type="button"
                  className="btn btn-danger-line btn-sm"
                  disabled={pending}
                  onClick={() => startLink(chosen.spool, true)}
                >
                  {s.actions.replaceLink}
                </button>
              )}
            </span>
          </Notice>
        )}
      </div>
    );
    footer = (
      <>
        <button type="button" className="btn btn-secondary flex-1" onClick={() => setView('overview')}>
          {s.actions.back}
        </button>
        <button
          type="button"
          className="btn btn-primary flex-1"
          disabled={chosen === null || chosen.current || pending || stale !== null}
          onClick={() => {
            if (!chosen) return;
            if (link) startLink(chosen.spool, false);
            else startAssign(chosen.spool);
          }}
        >
          {pending && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
          {link ? s.actions.confirmLink : s.actions.confirmAssign}
        </button>
      </>
    );
  } else if (view === 'progress' && progress && progress.key === key) {
    const finished = progress.result !== null;
    const failed = progress.error !== null;
    const steps = assignProgress({ confirmed: progress.confirmed, finished, failed });
    const seconds = Math.max(0, Math.round((Date.now() - progress.startedAt) / 1000));
    const outcome = progress.result
      ? kProfileOutcome(progress.result.k_profile, progress.spool.filament_id ?? null, t, lang)
      : null;
    const rows: [string, StepState][] = progress.bambu
      ? [[s.stepBambu, failed ? 'failed' : finished ? 'done' : 'running']]
      : [
          [s.stepWrite, steps.write],
          [s.stepK, steps.kProfile],
        ];
    body = (
      <div className="flex flex-col gap-4" aria-live="polite">
        <div className="flex items-center justify-between gap-3">
          <span className="min-w-0 truncate font-semibold">{progress.spool.name}</span>
          {!finished && !failed && (
            <span className="figure muted text-xs">{s.elapsed(formatNumber(seconds))}</span>
          )}
        </div>
        <ol className="m-0 flex list-none flex-col gap-2 p-0">
          {rows.map(([text, state]) => (
            <li
              key={text}
              className="flex items-center justify-between gap-3 rounded-field bg-sunk px-3 py-2.5 inset-ring inset-ring-line"
            >
              <span className="min-w-0 text-sm">{text}</span>
              <span className={cn('led shrink-0', STEP_LED[state])}>{s.stepState[state]}</span>
            </li>
          ))}
        </ol>
        {progress.result && outcome && (
          <div className="flex flex-col gap-2">
            <p className="font-medium text-ok">{s.assigned(progress.spool.name, label)}</p>
            <Notice tone={outcome.tone === 'warn' ? 'warn' : 'plain'}>
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">{outcome.text}</span>
                {outcome.detail && <span className="muted text-[13px]">{outcome.detail}</span>}
              </span>
            </Notice>
          </div>
        )}
        {failed &&
          (isSlotsAwaitedError(progress.error) ? (
            // The bridge waits for the slot values after a connect: a passing hint, try again in a moment.
            <Notice tone="plain">{bridgeActionErrorMessage(progress.error, t, origin)}</Notice>
          ) : (
            <Notice tone="bad">
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">{s.assignFailed}</span>
                <span>{bridgeActionErrorMessage(progress.error, t, origin)}</span>
              </span>
            </Notice>
          ))}
      </div>
    );
    footer = failed ? (
      <>
        <button type="button" className="btn btn-secondary flex-1" onClick={onClose}>
          {t.common.close}
        </button>
        <button type="button" className="btn btn-primary flex-1" onClick={() => setView('pick')}>
          {s.actions.back}
        </button>
      </>
    ) : (
      <button
        type="button"
        className={cn('btn flex-1', finished ? 'btn-primary' : 'btn-secondary')}
        onClick={finished ? onClose : () => setView('overview')}
        disabled={!finished && slot === undefined}
      >
        {finished ? s.actions.done : s.actions.back}
      </button>
    );
  } else if (slot && view === 'remove') {
    const name = slot.spool?.name ?? s.missingSpool(String(slot.assignment?.spool_id ?? ''));
    body = (
      <div className="flex flex-col gap-3">
        <p className="font-medium">{holderOnly ? s.clearTitle : s.removeTitle(label)}</p>
        <p className="text-sm text-ink-2">
          {holderOnly ? s.clearText : slot.external ? s.removeTextExternal(name) : s.removeText(name, label)}
        </p>
      </div>
    );
    footer = (
      <>
        <button type="button" className="btn btn-secondary flex-1" onClick={() => setView('overview')}>
          {t.common.cancel}
        </button>
        <button
          type="button"
          className={cn('btn flex-1', holderOnly ? 'btn-primary' : 'btn-danger')}
          disabled={actions.release.isPending}
          onClick={remove}
        >
          {actions.release.isPending
            ? t.common.pleaseWait
            : holderOnly
              ? s.actions.confirmClear
              : s.actions.remove}
        </button>
      </>
    );
  }

  const heading =
    view === 'pick'
      ? s.pickTitle(label)
      : view === 'link'
        ? s.linkTitle(label)
        : view === 'progress'
          ? s.progressTitle(label)
          : title;

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={heading}
      description={slot && view === 'overview' ? <ReportedLine slot={slot} /> : undefined}
      footer={footer}
    >
      {body}
    </BottomSheet>
  );
}
