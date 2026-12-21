// The app's camera endpoints for viewers (camera contract 1, docs/CAMERA_CHANNEL.md in the umbrella repo): typed
// calls, used by lib/realtimeCamera.ts and the status query (api/cameraQueries.ts).

import type {
  CameraFeed,
  CameraScope,
  CameraStatus,
  ViewerHeartbeat,
  ViewerOffer,
} from '../../shared/realtimeCamera';
import { request } from './client';

export const cameraApi = {
  status: () => request<CameraStatus>('/api/camera/status'),
  openViewer: (body: { scope: CameraScope; quality: CameraFeed; viewer_id?: string }) =>
    request<ViewerOffer>('/api/camera/viewers', { method: 'POST', body }),
  answer: (viewerId: string, sdp: string) =>
    request<void>(`/api/camera/viewers/${viewerId}/answer`, { method: 'PUT', body: { sdp } }),
  heartbeat: (viewerId: string) =>
    request<ViewerHeartbeat>(`/api/camera/viewers/${viewerId}/heartbeat`, { method: 'POST' }),
  /** Fire and forget, also while the page is being left (`keepalive`). */
  closeViewer: (viewerId: string): void => {
    void fetch(`/api/camera/viewers/${viewerId}`, {
      method: 'DELETE',
      credentials: 'same-origin',
      keepalive: true,
    }).catch(() => {});
  },
};
