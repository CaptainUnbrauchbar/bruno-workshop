// The camera frame (docs/DESIGN.md, “Camera frame”), shared by both players: go2rtc's for admins over the VPN
// (./PrinterCamera.tsx) and the Realtime player for friends through the app (../camera/RealtimeCamera.tsx). 16:9 on a
// dark ground in both modes, the state at the top left on an opaque dark chip – `[live]` in light red – and full
// screen at the bottom right (the browser's, or on the iPhone the frame's own: ./useCameraFullscreen.ts); only in
// full screen the picture zooms (./useCameraZoom.ts). The frame knows nothing of the connection: the player puts its
// picture into the layer `hostRef` points at (go2rtc's player appends its own element there, the Realtime player
// renders a <video> as `children`), and says what the chip, the spinner and the line in the frame show.

import { LoaderCircle, Maximize, Minimize } from 'lucide-react';
import { useRef, type ReactNode, type RefObject } from 'react';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';
import { useCameraFullscreen } from './useCameraFullscreen';
import { useCameraZoom } from './useCameraZoom';

/** A line in the frame instead of the picture: what is wrong, what to do, and optionally a button. */
export interface CameraFrameMessage {
  title: string;
  hint: string;
  action?: ReactNode;
}

interface CameraFrameProps {
  /** The picture's layer: the player's picture goes in here, and it is what zooms in full screen. */
  hostRef: RefObject<HTMLDivElement | null>;
  /** The word on the chip. */
  chip: string;
  /** A picture plays: the chip turns to `[live]` red and the full-screen button shows. */
  live: boolean;
  /** Connecting or waiting for the picture: the spinner, with the chip's word for screen readers. */
  waiting: boolean;
  message: CameraFrameMessage | null;
  /** `edge`: the full width without corners on the phone, the card's corners on the desktop (a page's camera).
   * `card`: always the card's corners (a sheet). */
  shape: 'edge' | 'card';
  /** Rendered inside the picture's layer (the Realtime player's <video>); go2rtc's player brings its own. */
  children?: ReactNode;
}

export function CameraFrame({ hostRef, chip, live, waiting, message, shape, children }: CameraFrameProps) {
  const c = useT().printerCamera;
  const frameRef = useRef<HTMLDivElement>(null);
  const fullscreen = useCameraFullscreen(frameRef);
  // Pinch, pan and double tap only in full screen (the owner's decision of 2026-12-21).
  const zoomed = useCameraZoom(frameRef, hostRef, fullscreen.full);
  const ownFull = fullscreen.full && fullscreen.mode === 'own';

  return (
    <div
      ref={frameRef}
      role="group"
      aria-label={c.label}
      className={cn(
        'camera-frame w-full overflow-hidden [&:fullscreen]:rounded-none',
        // The frame's own full screen (the iPhone): fixed over the page and the tab bar, on its dark ground.
        ownFull ? 'fixed inset-0 z-60 rounded-none' : 'relative aspect-video',
        !ownFull && (shape === 'edge' ? 'rounded-none lg:rounded-card' : 'rounded-card'),
        fullscreen.full && 'camera-full touch-none select-none',
        zoomed && 'cursor-grab',
      )}
    >
      <div ref={hostRef} className="camera-zoom absolute inset-0">
        {children}
      </div>
      <span className="camera-chip">
        <span className={cn('led', live && 'led-live camera-live')}>{chip}</span>
      </span>
      {waiting && (
        <div className="absolute inset-0 flex items-center justify-center" role="status">
          <LoaderCircle className="camera-muted size-6 animate-spin" aria-hidden />
          <span className="sr-only">{chip}</span>
        </div>
      )}
      {message && (
        <div
          role="status"
          className="absolute inset-0 flex flex-col items-center justify-center gap-1 px-6 pt-6 text-center"
        >
          <p className="camera-ink m-0 text-sm font-medium">{message.title}</p>
          <p className="camera-muted m-0 max-w-sm text-xs">{message.hint}</p>
          {message.action}
        </div>
      )}
      {/* Also without a picture while in full screen: the frame's own full screen has no other way out on a phone. */}
      {(live || fullscreen.full) && (
        <button
          type="button"
          className="camera-button absolute right-2 bottom-2"
          aria-label={fullscreen.full ? c.exitFullscreen : c.fullscreen}
          onClick={fullscreen.toggle}
        >
          {fullscreen.full ? (
            <Minimize className="size-[18px]" aria-hidden />
          ) : (
            <Maximize className="size-[18px]" aria-hidden />
          )}
        </button>
      )}
    </div>
  );
}
