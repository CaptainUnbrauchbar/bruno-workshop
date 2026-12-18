// go2rtc's player (vendor/go2rtc/video-rtc.js, vendored unchanged, MIT – see the NOTICE there) as the printer's
// camera uses it, the way the bridge's device page does: WebRTC first, MSE over the WebSocket as the fallback, video
// only, no ICE servers (the camera decision rules out public STUN servers; go2rtc offers its own addresses). Loaded
// only once the bridge says there is a camera (PrinterCamera.tsx imports this module on demand).
//
// The player reconnects by itself with the URL it has, and a ticket opens one connection only, so the element
// never connects by itself here: every wish of the player to connect goes to the controller (lib/printerCamera.ts),
// which fetches a new ticket and calls `open()`. It also never disconnects by itself (`background`): the app closes
// it at once when the view closes, the page is hidden or the bridge goes away, instead of the player's 5 s grace.

import type { CameraPlayerHooks, CameraPlayerPort } from '../../lib/printerCamera';
import { VideoRTC } from '../../vendor/go2rtc/video-rtc.js';

const TAG = 'printer-camera-video';

class CameraPlayerElement extends VideoRTC {
  hooks: CameraPlayerHooks | null = null;
  /** The WebSocket opened last: the close of an older one, or of one closed on purpose, is not reported. */
  private current: WebSocket | null = null;
  /** `open()` ran at least once: before that a wish to connect is only the first insert into the page. */
  private started = false;

  constructor() {
    super();
    this.mode = 'webrtc,mse';
    this.media = 'video';
    this.background = true;
    this.visibilityCheck = false;
    this.pcConfig = { ...this.pcConfig, iceServers: [] };
  }

  override oninit(): void {
    super.oninit();
    this.video.muted = true;
    this.video.controls = false;
    this.video.disablePictureInPicture = true;
    this.video.addEventListener('playing', () => this.hooks?.playing());
  }

  /** The player's own wish to connect (the insert, its reconnect timer, a failed WebRTC connection). */
  override onconnect(): boolean {
    if (this.ws || this.pc) return false;
    if (this.started) this.hooks?.dropped();
    return false;
  }

  /** One connection to the relay: the player's original with the URL, which is forgotten at once. */
  open(url: string): void {
    if (this.ws || this.pc) this.shut();
    this.started = true;
    this.wsURL = url;
    const began = super.onconnect();
    this.wsURL = '';
    const ws = this.ws;
    if (!began || !ws) {
      this.hooks?.closed(1006, false);
      return;
    }
    this.current = ws;
    let opened = false;
    ws.addEventListener('open', () => {
      opened = true;
    });
    // Runs after the player's own handler, which has planned a reconnect with the spent URL.
    ws.addEventListener('close', (event) => {
      if (this.current !== ws) return;
      this.current = null;
      // Once the picture comes over WebRTC the player closes the WebSocket itself: nothing is wrong.
      if (this.pcState === WebSocket.OPEN) return;
      this.cancelReconnect();
      this.hooks?.closed(event.code, opened);
    });
  }

  /** Closes the WebSocket and the WebRTC connection now and empties the picture. */
  shut(): void {
    this.current = null;
    this.cancelReconnect();
    if (this.video) this.ondisconnect();
  }

  private cancelReconnect(): void {
    if (this.reconnectTID) clearTimeout(this.reconnectTID);
    this.reconnectTID = 0;
  }
}

/** Puts a player into `host` and hands it to the controller. */
export function createCameraPlayer(host: HTMLElement, hooks: CameraPlayerHooks): CameraPlayerPort {
  if (!customElements.get(TAG)) customElements.define(TAG, CameraPlayerElement);
  const element = document.createElement(TAG) as CameraPlayerElement;
  element.hooks = hooks;
  host.replaceChildren(element);
  return { open: (url) => element.open(url), close: () => element.shut() };
}
