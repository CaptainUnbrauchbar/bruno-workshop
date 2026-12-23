// The admin's printer view (AP-14): the bridge's printer snapshot, polled (lib/printer.ts decides how often). States:
// not set up on this device, asking, the bridge unreachable / not allowed by the browser / token refused / a newer
// version / something else answering (each with what to check), the printer unreachable from the bridge (the last
// values stay, marked), values of a simulation or a replay (marked), and the printer itself (with “Ignore issue” on a
// plate warning pause).

import {
  Gauge,
  KeyRound,
  ListOrdered,
  LoaderCircle,
  PlugZap,
  RefreshCw,
  ServerOff,
  Settings,
  ShieldBan,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { PrinterSnapshot } from '../../shared/bridge';
import { BridgeError, describeBridgeError } from '../api/bridge';
import {
  useBridgePlug,
  useBridgePrinter,
  useBridgePrinterLive,
  useBridgeSettings,
  useBridgeSlots,
} from '../api/bridgeQueries';
import { useSpoolWeights } from '../api/inventory/queries';
import { BridgeStatusLight } from '../components/BridgeStatusLight';
import { EmptyState } from '../components/EmptyState';
import { PageHeader } from '../components/PageHeader';
import { BridgeQueueView } from '../components/printer/BridgeQueueView';
import { PrinterView } from '../components/printer/PrinterView';
import { useT } from '../i18n';
import { cn } from '../lib/cn';
import { appName } from '../lib/appConfig';
import { formatClock } from '../lib/format';
import { printerPoweredOff } from '../lib/plug';
import { statusFromPrinter } from '../lib/printer';
import { traySignature, withInventoryWeights } from '../lib/slots';

const SETTINGS_LINK = '/more#bridge';

function SourceNotice({ snapshot }: { snapshot: PrinterSnapshot }) {
  const t = useT();
  if (snapshot.source === 'printer') return null;
  return (
    <div
      className="flex flex-col gap-1 rounded-field border border-warn/40 bg-warn-soft px-4 py-3 sm:flex-row sm:items-center sm:gap-3"
      role="note"
    >
      <span className="led shrink-0 text-warn">{t.printer.sourceMarker[snapshot.source]}</span>
      <span className="text-sm text-ink-2">
        {snapshot.source === 'simulation' ? t.printer.simulationNote : t.printer.replayNote}
      </span>
    </div>
  );
}

const NOTICE_TONE = {
  bad: 'border-bad/40 bg-bad-soft',
  warn: 'border-warn/40 bg-warn-soft',
  quiet: 'border-line bg-sunk',
} as const;

function Notice({ tone, children }: { tone: keyof typeof NOTICE_TONE; children: ReactNode }) {
  return (
    <div role="status" className={cn('rounded-field border px-4 py-3 text-sm text-ink', NOTICE_TONE[tone])}>
      {children}
    </div>
  );
}

function ErrorState({
  error,
  onRetry,
  retrying,
}: {
  error: unknown;
  onRetry: () => void;
  retrying: boolean;
}) {
  const t = useT();
  const text = describeBridgeError(error, t, window.location.origin);
  const kind = error instanceof BridgeError ? error.kind : null;
  const icon =
    error instanceof BridgeError && error.localNetwork
      ? ShieldBan
      : kind === 'unauthorized' || kind === 'forbidden'
        ? KeyRound
        : kind === 'unsupported_version'
          ? RefreshCw
          : kind === 'invalid_response'
            ? PlugZap
            : ServerOff;
  return (
    <EmptyState
      icon={icon}
      title={text.title}
      action={
        <div className="flex flex-wrap justify-center gap-2">
          {kind === 'unsupported_version' ? (
            <button type="button" className="btn btn-secondary" onClick={() => window.location.reload()}>
              {t.app.reload}
            </button>
          ) : (
            <button type="button" className="btn btn-secondary" onClick={onRetry} disabled={retrying}>
              {retrying && <LoaderCircle className="size-5 animate-spin" aria-hidden />}
              {t.common.retry}
            </button>
          )}
          <Link to={SETTINGS_LINK} className="btn btn-ghost">
            {t.printer.toSettings}
          </Link>
        </div>
      }
    >
      {text.hints.length > 0 && (
        <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-left">
          {text.hints.map((hint) => (
            <li key={hint}>{hint}</li>
          ))}
        </ul>
      )}
    </EmptyState>
  );
}

export function PrinterPage() {
  const t = useT();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: 'status' | 'queue' = searchParams.get('tab') === 'queue' ? 'queue' : 'status';
  const selectTab = (next: 'status' | 'queue') => {
    setSearchParams(
      (prev) => {
        const copy = new URLSearchParams(prev);
        if (next === 'queue') copy.set('tab', 'queue');
        else copy.delete('tab');
        return copy;
      },
      { replace: true },
    );
  };
  const { settings, revision } = useBridgeSettings();
  const printer = useBridgePrinter(settings, revision);
  const liveState = useBridgePrinterLive(settings, revision);
  const live = liveState === 'live';
  const snapshot = printer.data;
  const status = statusFromPrinter(settings !== null, snapshot, printer.error);
  const slots = useBridgeSlots(settings, revision, traySignature(snapshot));
  // A slot's grams from the inventory, which a weighing changes at once; the bridge's copy may be minutes old.
  const weights = useSpoolWeights(settings !== null, slots.data?.slots);
  const plug = useBridgePlug(settings, revision);
  // The plug says it is off: the printer has no power – "off", not "unreachable".
  const poweredOff = snapshot !== undefined && printerPoweredOff(plug.data, snapshot.connection.reachable);

  let body: ReactNode;
  if (!settings) {
    body = (
      <EmptyState
        icon={Settings}
        title={t.printer.notSetUpTitle}
        action={
          <Link to={SETTINGS_LINK} className="btn btn-primary">
            {t.printer.setUp}
          </Link>
        }
      >
        {t.printer.notSetUpText}
      </EmptyState>
    );
  } else if (snapshot) {
    const away = !snapshot.connection.reachable;
    const problem = describeBridgeError(printer.error, t, window.location.origin);
    const plateAttention = snapshot.plate.state !== 'clear';
    const tabs = [
      ['status', t.printer.tabs.status],
      ['queue', t.printer.tabs.queue],
    ] as const;
    body = (
      <div className="flex flex-col gap-4 lg:gap-6">
        {/* A large segmented control (owner, 2026-12-19): the whole width on the phone, 30 rem on the desktop; 48 px
            segments, 15 px text and an icon each from 640 px (the phone keeps the room for the plate's dot). */}
        <div
          role="tablist"
          aria-label={t.printer.title}
          className="seg grid w-full grid-cols-2 gap-1 p-1 lg:max-w-[30rem]"
        >
          {tabs.map(([value, label]) => {
            const selected = tab === value;
            const Icon = value === 'status' ? Gauge : ListOrdered;
            return (
              <button
                key={value}
                type="button"
                role="tab"
                id={`printer-tab-${value}`}
                aria-selected={selected}
                aria-controls={selected ? `printer-panel-${value}` : undefined}
                className={cn(
                  'btn min-h-12 gap-2 px-2 text-sm sm:text-[15px]',
                  selected ? 'seg-item-active' : 'seg-item hover:bg-surface/60',
                )}
                onClick={() => selectTab(value)}
              >
                <Icon className="hidden size-[18px] sm:block" aria-hidden />
                <span>{label}</span>
                {value === 'queue' && plateAttention && (
                  <span
                    className={cn('size-2 rounded-full', selected ? 'bg-white' : 'bg-warn')}
                    aria-hidden
                  />
                )}
              </button>
            );
          })}
        </div>

        <SourceNotice snapshot={snapshot} />
        {printer.error ? (
          <Notice tone="bad">
            <span className="font-semibold">{problem.title}</span>{' '}
            {t.printer.stale(formatClock(snapshot.generated_at))}
            {printer.error instanceof BridgeError && printer.error.localNetwork && ` ${problem.hints[0]}`}
          </Notice>
        ) : away && poweredOff ? (
          <Notice tone="quiet">{t.plug.printerOff}</Notice>
        ) : (
          away && (
            <Notice tone="warn">
              {snapshot.connection.since
                ? t.printer.printerAway(formatClock(snapshot.connection.since))
                : t.printer.printerAwayNoSince}
            </Notice>
          )
        )}

        <div id={`printer-panel-${tab}`} role="tabpanel" aria-labelledby={`printer-tab-${tab}`}>
          {tab === 'queue' ? (
            <BridgeQueueView
              settings={settings}
              revision={revision}
              snapshot={snapshot}
              active={tab === 'queue'}
              plugConfigured={plug.data?.configured === true}
            />
          ) : (
            <PrinterView
              snapshot={snapshot}
              settings={settings}
              revision={revision}
              slotControl={{
                slots: withInventoryWeights(slots.data?.slots, weights),
                error: slots.error,
                freshness: slots.data,
              }}
              plug={plug.data}
            />
          )}
        </div>
      </div>
    );
  } else if (printer.error) {
    body = (
      <ErrorState
        error={printer.error}
        onRetry={() => void printer.refetch()}
        retrying={printer.isFetching}
      />
    );
  } else {
    body = (
      <div className="muted flex min-h-60 items-center justify-center gap-2" role="status">
        <LoaderCircle className="size-5 animate-spin" aria-hidden />
        {t.printer.loading}
      </div>
    );
  }

  return (
    <div>
      <title>{`${t.printer.title} · ${appName()}`}</title>
      <PageHeader
        title={t.printer.title}
        actions={
          <div className="flex items-center gap-1">
            {/* Not while the first connection is being set up: no flash of `polling` on every visit. */}
            {settings && snapshot && liveState !== 'connecting' && (
              <span
                className={cn('led', live ? 'text-ink-2' : 'text-muted')}
                title={live ? t.printer.path.liveHint : t.printer.path.pollingHint}
              >
                {live ? t.printer.path.live : t.printer.path.polling}
              </span>
            )}
            <Link
              to={SETTINGS_LINK}
              className="flex min-h-11 items-center rounded-lg px-2 hover:bg-raised"
              aria-label={`${t.bridge.statusLabel(t.bridge.status[status])} – ${t.printer.toSettings}`}
            >
              <BridgeStatusLight status={status} />
            </Link>
          </div>
        }
      />
      <div className="px-4 pb-8 lg:px-10 lg:pb-12">{body}</div>
    </div>
  );
}
