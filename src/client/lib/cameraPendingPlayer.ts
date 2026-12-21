// TEMPORARY (camera for friends): the stand-ins of lib/realtimeCamera.ts (`startRealtimeCamera`) and of the call
// `GET /api/camera/status`, until those are on main; delete with ./cameraPending.ts. In a dev run they can be steered
// from the browser's console: localStorage `camera-stub-live` = '1' plays a still test picture ('denied': refused),
// `camera-stub-status` = a JSON CameraStatus. In a build they ask the real endpoint and never play.

import { request } from '../api/client';
import type { CameraStatus, RealtimeCameraOptions } from './cameraPending';

const devFlag = (key: string): string | null =>
  import.meta.env.DEV && typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;

/** Stand-in: connects to nothing. In a dev run with `camera-stub-live` it plays a still test picture. */
export function startRealtimeCamera(video: HTMLVideoElement, options: RealtimeCameraOptions): () => void {
  options.onState('connecting');
  let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
    timer = undefined;
    const mode = devFlag('camera-stub-live');
    if (mode === 'denied') return options.onState('denied');
    if (mode !== '1') return options.onState('waiting');
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const context = canvas.getContext('2d');
    if (context) {
      const gradient = context.createLinearGradient(0, 0, 0, 720);
      gradient.addColorStop(0, '#3a3f44');
      gradient.addColorStop(1, '#16181a');
      context.fillStyle = gradient;
      context.fillRect(0, 0, 1280, 720);
      context.fillStyle = '#5c6166';
      context.fillRect(240, 560, 800, 40);
      context.fillStyle = '#d9822b';
      context.fillRect(560, 430, 160, 130);
    }
    video.srcObject = canvas.captureStream(1);
    void video.play().catch(() => undefined);
    options.onState('live');
  }, 400);
  return () => {
    clearTimeout(timer);
    video.srcObject = null;
  };
}

export async function fetchCameraStatus(): Promise<CameraStatus> {
  const mock = devFlag('camera-stub-status');
  if (mock) return JSON.parse(mock) as CameraStatus;
  return request<CameraStatus>('/api/camera/status');
}
