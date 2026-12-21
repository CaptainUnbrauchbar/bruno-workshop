// Full screen for the camera frame (PrinterCamera.tsx). Where the browser has the Fullscreen API for elements
// (Android, desktop) the frame asks for it. The iPhone has none (`document.fullscreenEnabled` is false), so there the
// frame takes the screen itself: fixed over everything on its dark ground, the page behind it not scrolling. Native
// full screen of the video (`webkitEnterFullscreen`) would give iOS's own player instead: its controls for a live
// stream, no zoom of ours, and it is unsure with the player's Managed Media Source. The frame's own full screen closes
// with its button, Escape and the browser's back (it adds one history entry, which it takes back again when closed
// otherwise).

import { useCallback, useEffect, useState, type RefObject } from 'react';

/** Marks the history entry of the frame's own full screen; the router's own state stays as it was. */
const HISTORY_MARK = 'cameraFullscreen';

const ownEntry = () => {
  const state: unknown = window.history.state;
  return typeof state === 'object' && state !== null && HISTORY_MARK in state;
};

export interface CameraFullscreen {
  /** The frame fills the screen (either way). */
  full: boolean;
  /** `native`: the Fullscreen API; `own`: the frame fixed over the page (the iPhone). */
  mode: 'native' | 'own';
  toggle: () => void;
}

export function useCameraFullscreen(frame: RefObject<HTMLElement | null>): CameraFullscreen {
  const [mode] = useState<'native' | 'own'>(() =>
    typeof document !== 'undefined' && document.fullscreenEnabled === true ? 'native' : 'own',
  );
  const [nativeFull, setNativeFull] = useState(false);
  const [ownFull, setOwnFull] = useState(false);

  useEffect(() => {
    if (mode !== 'native') return;
    const update = () =>
      setNativeFull(document.fullscreenElement !== null && document.fullscreenElement === frame.current);
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, [frame, mode]);

  // Closing goes through the history entry, so that back, Escape and the button end it the same way.
  const closeOwn = useCallback(() => {
    if (ownEntry()) window.history.back();
    else setOwnFull(false);
  }, []);

  useEffect(() => {
    if (!ownFull) return;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = 'hidden';
    const onPop = () => {
      if (!ownEntry()) setOwnFull(false);
    };
    // Capture and cancel: Escape inside a sheet would close the sheet's dialog as well.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeOwn();
    };
    window.addEventListener('popstate', onPop);
    document.addEventListener('keydown', onKey, true);
    return () => {
      root.style.overflow = overflow;
      window.removeEventListener('popstate', onPop);
      document.removeEventListener('keydown', onKey, true);
      // Still on top only when the frame goes away in full screen (the sheet closed): take the entry back.
      if (ownEntry()) window.history.back();
    };
  }, [ownFull, closeOwn]);

  const toggle = () => {
    if (mode === 'native') {
      if (nativeFull) void document.exitFullscreen().catch(() => undefined);
      else void frame.current?.requestFullscreen().catch(() => undefined);
      return;
    }
    if (ownFull) {
      closeOwn();
      return;
    }
    const state: unknown = window.history.state;
    window.history.pushState({ ...(typeof state === 'object' ? state : null), [HISTORY_MARK]: true }, '');
    setOwnFull(true);
  };

  return { full: mode === 'native' ? nativeFull : ownFull, mode, toggle };
}
