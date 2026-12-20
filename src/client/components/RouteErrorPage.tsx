// The error page of the routes: an error a page threw, or a lazy page that did not load. For the latter it asks the
// start watchdog to repair the page (lib/startRepair.ts) when the chunk's URL proves the cache broken – a plain
// reload would get the same broken cache again; a dropped request is no proof, and a repair would throw away the
// caches on a bad connection.

import { TriangleExclamationPoint } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { isRouteErrorResponse, useRouteError } from 'react-router';
import { useT } from '../i18n';
import {
  cacheIsBroken,
  chunkUrlOf,
  isChunkLoadError,
  runStartRepair,
  type ChunkProbe,
} from '../lib/startRepair';
import { EmptyState } from './EmptyState';

/** The browser's Cache Storage and fetch, as lib/startRepair.ts asks for them. */
const probe = (): ChunkProbe => ({
  caches: typeof caches === 'undefined' ? undefined : caches,
  fetch: (url, init) => fetch(url, init),
});

export function RouteErrorPage() {
  const t = useT();
  const error = useRouteError();
  // A lazy chunk that did not load. By itself the page repairs only on proof of a broken cache (the chunk's URL,
  // which Safari does not name); the button repairs on such proof or without a URL, else it reloads as for any
  // other error. The watchdog's guard allows one repair in 10 minutes (it reloads by itself).
  const chunk = isChunkLoadError(error);
  const url = chunk ? chunkUrlOf(error, window.location.origin) : null;
  const asked = useRef(false);
  useEffect(() => {
    if (url === null || asked.current) return;
    asked.current = true;
    void cacheIsBroken(url, probe()).then((broken) => broken && runStartRepair(window));
  }, [url]);
  const reload = async () => {
    if (chunk && (url === null || (await cacheIsBroken(url, probe()))) && runStartRepair(window)) return;
    window.location.assign('/');
  };
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : t.common.unknownError;
  return (
    <div className="min-h-dvh lg:pl-64">
      <EmptyState
        icon={TriangleExclamationPoint}
        title={t.app.errorTitle}
        action={
          <button type="button" className="btn btn-primary" onClick={() => void reload()}>
            {t.app.reload}
          </button>
        }
      >
        {message}
      </EmptyState>
    </div>
  );
}
