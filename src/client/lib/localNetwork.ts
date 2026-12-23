// The browser's permission for the local network. Chrome asks the user before a public page may call an address in the
// local network (the bridge's tailnet address counts as one). Until that is allowed a call to the bridge fails like one
// to a bridge that is away, or waits for the prompt until its time-out; the error does not say why. The state of the
// permission does, so it is read when a call failed without an answer.

/** Why the browser keeps a call from the local network: not allowed yet (it asks), or blocked. */
export type LocalNetworkBlock = 'prompt' | 'denied';

/** Its names, newest first; a browser throws for one it does not know. Chrome split it into network and computer. */
const NETWORK = ['local-network', 'local-network-access'];
const COMPUTER = ['loopback-network', 'local-network-access'];

const isThisComputer = (hostname: string) =>
  hostname === 'localhost' ||
  hostname.endsWith('.localhost') ||
  hostname === '[::1]' ||
  /^127\./.test(hostname);

/** The Worker's types, which this file compiles with as well, know neither. */
interface Browser {
  location?: { hostname: string };
  navigator?: { permissions?: { query(descriptor: { name: string }): Promise<{ state: string }> } };
}

/** What the permission says about calls to `url`; `null` when it allows them, or does not exist or matter here. */
export async function localNetworkBlock(url: string): Promise<LocalNetworkBlock | null> {
  const { location, navigator } = globalThis as unknown as Browser;
  // An app that runs on this computer itself needs no permission.
  if (!navigator?.permissions || !location || isThisComputer(location.hostname)) return null;
  for (const name of isThisComputer(new URL(url).hostname) ? COMPUTER : NETWORK) {
    try {
      const { state } = await navigator.permissions.query({ name });
      return state === 'prompt' || state === 'denied' ? state : null;
    } catch {
      // Not a name this browser knows: the next one.
    }
  }
  return null;
}
