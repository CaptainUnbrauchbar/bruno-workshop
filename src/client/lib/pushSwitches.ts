// The person's push switches in the client's cache (AP-40), DOM-free. Two quick taps on different switches send two
// requests; each answer is the whole list as the server had it at that moment, so it is applied to its own switch
// only – otherwise the first answer would put the second switch back until the second answer comes.

import type { PushEvent } from '../../shared/pushEvents';
import type { PushPreference } from '../../shared/schemas';

/** `list` with `event` taken from `source` (an answer, or the list before a refused change); the rest as it is. */
export function withSwitchFrom(
  list: readonly PushPreference[] | undefined,
  source: readonly PushPreference[] | undefined,
  event: PushEvent,
): PushPreference[] | undefined {
  const value = source?.find((entry) => entry.event === event);
  if (!list || !value) return list ? [...list] : undefined;
  return list.map((entry) => (entry.event === event ? value : entry));
}

/** `list` with `event` set to `enabled` at once (before the server answers). */
export function withSwitch(
  list: readonly PushPreference[] | undefined,
  event: PushEvent,
  enabled: boolean,
): PushPreference[] | undefined {
  return list?.map((entry) => (entry.event === event ? { ...entry, enabled } : entry));
}
