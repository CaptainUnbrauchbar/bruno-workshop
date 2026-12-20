// The error page of the routes: an error a page threw, or a lazy page that did not load. For the latter it asks the
// start watchdog to repair the page (lib/startRepair.ts): a plain reload would get the same broken cache again.

import { TriangleExclamationPoint } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { isRouteErrorResponse, useRouteError } from 'react-router';
import { useT } from '../i18n';
import { isChunkLoadError, runStartRepair } from '../lib/startRepair';
import { EmptyState } from './EmptyState';

export function RouteErrorPage() {
  const t = useT();
  const error = useRouteError();
  // A lazy chunk that did not load: a reload would get the same broken cache, so the start watchdog repairs (once
  // per 10 minutes, it reloads by itself); within its guard the button reloads as for any other error.
  const chunk = isChunkLoadError(error);
  const asked = useRef(false);
  useEffect(() => {
    if (!chunk || asked.current) return;
    asked.current = true;
    runStartRepair(window);
  }, [chunk]);
  const reload = () => {
    if (chunk && runStartRepair(window)) return;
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
          <button type="button" className="btn btn-primary" onClick={reload}>
            {t.app.reload}
          </button>
        }
      >
        {message}
      </EmptyState>
    </div>
  );
}
