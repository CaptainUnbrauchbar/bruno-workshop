// The printer's status for people who watch the camera (`GET /api/camera/status`): asked while the page that needs
// it is open and visible, at the pace of lib/liveCamera.ts (`CAMERA_STATUS_POLL_MS`).

import { useQuery } from '@tanstack/react-query';
import { useDocumentVisible } from '../../api/bridgeQueries';
import { fetchCameraStatus } from '../../lib/cameraPendingPlayer';

export const cameraStatusKey = ['camera-status'] as const;

export function useCameraStatus(enabled: boolean, everyMs: number) {
  const visible = useDocumentVisible();
  return useQuery({
    queryKey: cameraStatusKey,
    queryFn: fetchCameraStatus,
    enabled,
    refetchInterval: visible ? everyMs : false,
    refetchIntervalInBackground: false,
  });
}
