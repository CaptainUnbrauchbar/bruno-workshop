// Status of the bridge connection (admins): a state as in the design “Konsole” – a short word in brackets.
// `rail`: on the dark navigation, which keeps its dark colours in both modes.

import type { BridgeStatus } from '../api/bridge';
import { useT } from '../i18n';
import { cn } from '../lib/cn';

const TONE: Record<BridgeStatus, string> = {
  connected: 'text-ok',
  unconfigured: 'text-muted',
  checking: 'text-ink-2',
  token: 'text-bad',
  blocked: 'text-bad',
  unreachable: 'text-bad',
};

const RAIL_TONE: Record<BridgeStatus, string> = {
  connected: 'text-rail-ok',
  unconfigured: 'text-rail-muted',
  checking: 'text-rail-muted',
  token: 'text-rail-bad',
  blocked: 'text-rail-bad',
  unreachable: 'text-rail-bad',
};

export function BridgeStatusLight({
  status,
  rail = false,
  prefix,
  className,
}: {
  status: BridgeStatus;
  rail?: boolean;
  /** A word before the status, e.g. “Bridge” in the navigation. */
  prefix?: string;
  className?: string;
}) {
  const t = useT();
  const word = t.bridge.status[status];
  return (
    <span
      role="status"
      aria-label={t.bridge.statusLabel(word)}
      className={cn('led', (rail ? RAIL_TONE : TONE)[status], status === 'checking' && 'led-live', className)}
    >
      {prefix ? `${prefix} · ${word}` : word}
    </span>
  );
}
