// The camera's quality for the layout of the moment (camera-phone-stream-720p): 720p in the phone layout, the
// camera's 1080p on the desktop (lib/printerCamera.ts, `cameraQualityFor`).

import { useEffect, useState } from 'react';
import {
  CAMERA_DESKTOP_MEDIA,
  CAMERA_QUALITY_SETTLE_MS,
  cameraQualityFor,
  type CameraQuality,
} from '../../lib/printerCamera';

/**
 * Known at once when the camera opens; a layout that changes later (a tablet rotated, a window resized across the
 * breakpoint) counts once it stayed for `CAMERA_QUALITY_SETTLE_MS`, so that a resize reconnects at most once.
 */
export function useCameraQuality(): CameraQuality {
  const [quality, setQuality] = useState(() =>
    cameraQualityFor(window.matchMedia(CAMERA_DESKTOP_MEDIA).matches),
  );
  useEffect(() => {
    const media = window.matchMedia(CAMERA_DESKTOP_MEDIA);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setQuality(cameraQualityFor(media.matches)), CAMERA_QUALITY_SETTLE_MS);
    };
    media.addEventListener('change', update);
    return () => {
      clearTimeout(timer);
      media.removeEventListener('change', update);
    };
  }, []);
  return quality;
}
