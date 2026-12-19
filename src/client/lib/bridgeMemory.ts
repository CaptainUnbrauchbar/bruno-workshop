// What this device saw last of a bridge, kept with the bridge's address: whether it offers a camera and whether it
// has a smart plug. A view lays itself out with it before the bridge answers – the camera's place, the status block's
// row for "power off after the print" – so that nothing moves under a finger a moment later. Only a hint for the
// first paint: the bridge's answer always wins. DOM-free; the store is the browser's localStorage unless a test
// passes one.

export type BridgeFlag = 'camera' | 'plug';

export interface FlagStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStore(): FlagStore | null {
  try {
    return (globalThis as { localStorage?: FlagStore }).localStorage ?? null;
  } catch {
    return null;
  }
}

const keyOf = (flag: BridgeFlag) => `bridge-${flag}`;

/** Keeps the bridge's last answer for `flag`, with the bridge's address. */
export function rememberBridgeFlag(
  flag: BridgeFlag,
  bridgeUrl: string,
  value: boolean,
  store: FlagStore | null = browserStore(),
): void {
  try {
    store?.setItem(keyOf(flag), JSON.stringify({ url: bridgeUrl, value }));
  } catch {
    // Private mode or a full store: the view lays itself out as without a memory.
  }
}

/** The last answer for `flag` from this bridge address; `undefined` when there is none, or it was another bridge's. */
export function rememberedBridgeFlag(
  flag: BridgeFlag,
  bridgeUrl: string,
  store: FlagStore | null = browserStore(),
): boolean | undefined {
  let stored: unknown;
  try {
    stored = JSON.parse(store?.getItem(keyOf(flag)) ?? 'null');
  } catch {
    return undefined;
  }
  if (typeof stored !== 'object' || stored === null) return undefined;
  const { url, value } = stored as { url?: unknown; value?: unknown };
  return url === bridgeUrl && typeof value === 'boolean' ? value : undefined;
}
