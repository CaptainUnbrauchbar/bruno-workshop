// Answers the service worker's question whether this page is running (public/sw-repair.js). A new service worker
// asks every open window when it installs; when none answers, it takes over by itself and reloads them, so that a
// page that cannot start still gets the new version (it could never show the update prompt). A healthy page answers
// and keeps the prompt (UpdatePrompt). It answers only once the app has rendered (main.tsx calls the returned
// function after createRoot().render()); questions that arrive earlier wait for that.
//
// Message types, shared with public/sw-repair.js (it cannot be imported from here; keep both in step): the worker
// sends { type: 'APP_ALIVE_PING' } with a MessagePort, the page answers { type: 'APP_ALIVE_PONG' } through the port.
// Messages from a service worker are queued until the document is parsed and the listener below is in place
// (ServiceWorkerContainer's client message queue), so startMessages() is not needed.

export const ALIVE_PING = 'APP_ALIVE_PING';
export const ALIVE_PONG = 'APP_ALIVE_PONG';

/** What is used of a MessagePort, a MessageEvent and navigator.serviceWorker (also testable in Node). */
export interface AlivePort {
  postMessage(message: unknown): void;
}
export interface AliveMessage {
  data: unknown;
  ports: readonly AlivePort[];
}
export interface AliveContainer {
  addEventListener(type: 'message', listener: (event: AliveMessage) => void): void;
}

function isPing(data: unknown): boolean {
  return typeof data === 'object' && data !== null && 'type' in data && data.type === ALIVE_PING;
}

/** Listens for the question; returns the function that marks the app as rendered and answers from then on. */
export function answerAlivePings(container: AliveContainer): () => void {
  let rendered = false;
  const waiting: AlivePort[] = [];
  const answer = (port: AlivePort) => {
    try {
      port.postMessage({ type: ALIVE_PONG });
    } catch {
      // The asking worker is gone: nothing to answer.
    }
  };
  container.addEventListener('message', (event) => {
    if (!isPing(event.data)) return;
    const port = event.ports[0];
    if (!port) return;
    if (rendered) answer(port);
    else waiting.push(port);
  });
  return () => {
    rendered = true;
    for (const port of waiting.splice(0)) answer(port);
  };
}
