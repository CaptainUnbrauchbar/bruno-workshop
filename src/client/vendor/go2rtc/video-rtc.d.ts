// Types for the part of go2rtc's player (video-rtc.js beside this file, vendored unchanged, MIT – see NOTICE) that
// the app uses. Only what the subclass in components/printer/cameraPlayer.ts reads, sets or overrides.

export class VideoRTC extends HTMLElement {
  /** Delay before a removed element disconnects; the app disconnects itself (`background = true`). */
  DISCONNECT_TIMEOUT: number;
  /** The player reconnects at most once in this many milliseconds. */
  RECONNECT_TIMEOUT: number;
  /** Modes to try, comma-separated (`webrtc`, `mse`, `hls`, `mp4`, `mjpeg`). */
  mode: string;
  /** Media to ask for (`video`, `audio`, `microphone`). */
  media: string;
  /** `true`: never disconnects by itself (no visibility or viewport handling). */
  background: boolean;
  visibilityThreshold: number;
  visibilityCheck: boolean;
  pcConfig: RTCConfiguration;
  /** `WebSocket.CONNECTING`, `OPEN` or `CLOSED`. */
  wsState: number;
  /** The same states for the peer connection; `OPEN` once the picture comes over WebRTC. */
  pcState: number;
  video: HTMLVideoElement;
  ws: WebSocket | null;
  wsURL: string;
  pc: RTCPeerConnection | null;
  connectTS: number;
  mseCodecs: string;
  disconnectTID: number;
  reconnectTID: number;

  set src(value: string | URL);
  play(): void;
  send(value: object): void;
  connectedCallback(): void;
  disconnectedCallback(): void;
  /** Creates the `<video>`; called once on the first `connectedCallback`. */
  oninit(): void;
  /** Opens the WebSocket to `wsURL`; `true` if it started one. */
  onconnect(): boolean;
  /** Closes the WebSocket and the peer connection and empties the `<video>`. */
  ondisconnect(): void;
  onopen(): string[];
  /** The WebSocket closed; schedules the player's own reconnect. `true` if it did. */
  onclose(): boolean;
}
