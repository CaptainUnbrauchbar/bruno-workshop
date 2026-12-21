// The Camera tab (camera for friends): for people allowed to watch the camera at any time (`camera.always`; the
// shell keeps everybody else out, lib/access.ts). The live picture on top – the full width on the phone, a frame of
// at most 960 px on the desktop – and below it a plain status of the printer: idle or offline, or the figures of the
// print with the colour of its filament. Whose print it is the page never says; only when it is the viewer's own
// request it says so and links to it.

import { Link, Navigate } from 'react-router';
import { useCurrentUser } from '../api/queries';
import { RealtimeCamera } from '../components/camera/RealtimeCamera';
import { useCameraStatus } from '../components/camera/useCameraStatus';
import { PageHeader } from '../components/PageHeader';
import { ErrorState } from '../components/QueryState';
import { RequestProgressCard } from '../components/RequestProgressCard';
import { useT } from '../i18n';
import { appName } from '../lib/appConfig';
import { cn } from '../lib/cn';
import { CAMERA_STATUS_POLL_MS, cameraPrint, cameraStatusView, hasCameraTab } from '../lib/liveCamera';
import type { CameraStatus } from '../lib/cameraPending';

const PRINTER_SCOPE = { kind: 'printer' } as const;

function PrinterStatus({ status, fetchedAt }: { status: CameraStatus; fetchedAt: number }) {
  const t = useT();
  const l = t.liveCamera.page;
  const print = cameraPrint(status);

  if (print.kind === 'idle' || print.kind === 'offline') {
    return (
      <section className="space-y-2" aria-label={l.printer}>
        <h2 className="section-title">{l.printer}</h2>
        <div className="card flex flex-col gap-1.5 p-4">
          <span className={cn('led', 'led-picked_up')} role="status">
            {l.state[print.kind]}
          </span>
          <p className="muted m-0 text-sm">{l[print.kind]}</p>
        </div>
      </section>
    );
  }

  const view = cameraStatusView(status, fetchedAt);
  return (
    <div className="space-y-3">
      {view && <RequestProgressCard view={view} title={l.printer} filamentHex={status.filament_hex} />}
      <div className="card flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
        <p className="m-0 text-sm font-medium">{print.kind === 'own' ? l.own : l.other}</p>
        {print.kind === 'own' && (
          <Link to={`/job/${print.requestId}`} className="btn btn-tonal btn-sm">
            {l.openOwn}
          </Link>
        )}
      </div>
    </div>
  );
}

export function CameraPage() {
  const t = useT();
  const l = t.liveCamera.page;
  const user = useCurrentUser();
  const allowed = user !== null && hasCameraTab(user);
  const status = useCameraStatus(allowed, CAMERA_STATUS_POLL_MS.page);
  // Admins may open every address, but they watch in the printer view.
  if (user?.role === 'admin') return <Navigate to="/admin/printer" replace />;

  return (
    <div className="pb-8">
      <title>{`${l.title} · ${appName()}`}</title>
      <PageHeader title={l.title} />
      <div className="space-y-5 px-4 lg:px-6">
        {allowed && (
          <div className="-mx-4 lg:mx-0 lg:max-w-[960px]">
            <RealtimeCamera
              scope={PRINTER_SCOPE}
              fallback={
                <div className="card mx-4 flex min-h-40 flex-col justify-center gap-1 p-4 lg:mx-0 lg:min-h-30">
                  <p className="m-0 text-sm font-medium">{l.deniedTitle}</p>
                  <p className="muted m-0 text-xs">{l.deniedText}</p>
                </div>
              }
            />
          </div>
        )}
        <div className="lg:max-w-[960px]">
          {status.data ? (
            <PrinterStatus status={status.data} fetchedAt={status.dataUpdatedAt} />
          ) : (
            status.isError && <ErrorState error={status.error} onRetry={() => void status.refetch()} />
          )}
        </div>
      </div>
    </div>
  );
}
