// The printer's status for camera viewers (`GET /api/camera/status`, camera contract 1 section 4.1): state,
// percent, layers, remaining time, filament colour, the asker's own running request and whether the camera is
// live. The bridge sends a status every 30 s; the query asks every 15 s while the page is visible, not at all in
// the background, and never again after a 403 (no camera permission).

import { useQuery } from '@tanstack/react-query';
import type { CameraStatus } from '../../shared/realtimeCamera';
import { cameraApi } from './camera';
import { ApiError } from './client';

export const cameraKeys = { status: ['camera-status'] as const };

/** How often the status is asked for while a camera view is open and visible. */
export const CAMERA_STATUS_POLL_MS = 15_000;

/** The camera status while `enabled`; `data` stays `undefined` for a person without camera permission (403). */
export function useCameraStatus(enabled = true) {
  return useQuery<CameraStatus, ApiError>({
    queryKey: cameraKeys.status,
    queryFn: () => cameraApi.status(),
    enabled,
    refetchInterval: (query) => (query.state.error?.status === 403 ? false : CAMERA_STATUS_POLL_MS),
    refetchIntervalInBackground: false,
    staleTime: 5_000,
    retry: (failures, error) => error.status !== 403 && error.status !== 401 && failures < 2,
  });
}
