// Who may watch the camera of an own request (camera contract 1, section 5), and the channel's message schema.
import { describe, expect, it } from 'vitest';
import { canSeeCameraAlways, canSeeOwnCamera } from '../../src/shared/cameraPermissions';
import {
  BridgeChannelMessageSchema,
  type HeldStatus,
  isStatusFresh,
  ownRequestCameraOpen,
  type PrinterStatus,
} from '../../src/shared/realtimeCamera';

const NOW = Date.parse('2026-12-21T14:00:00Z');
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const MIN = 60_000;

const status = (overrides: Partial<PrinterStatus> = {}): PrinterStatus => ({
  state: 'printing',
  percent: 10,
  layer: 3,
  total_layers: 100,
  remaining_minutes: 60,
  expected_end_at: null,
  job_id: 5,
  request_id: 17,
  filament_hex: null,
  captured_at: iso(0),
  ...overrides,
});
const held = (s: PrinterStatus, msAgo = 5_000): HeldStatus => ({ status: s, received_at: NOW - msAgo });
const none = { progress: null, last_job_end: null };

describe('ownRequestCameraOpen', () => {
  it('opens while the live status names the request under way', () => {
    expect(ownRequestCameraOpen(17, held(status()), none, NOW)).toBe(true);
    expect(ownRequestCameraOpen(17, held(status({ state: 'paused' })), none, NOW)).toBe(true);
    expect(ownRequestCameraOpen(17, held(status({ state: 'preparing' })), none, NOW)).toBe(true);
    expect(ownRequestCameraOpen(18, held(status()), none, NOW)).toBe(false);
    expect(ownRequestCameraOpen(17, held(status({ state: 'idle' })), none, NOW)).toBe(false);
    // An old status does not count.
    expect(ownRequestCameraOpen(17, held(status(), 2 * MIN), none, NOW)).toBe(false);
  });

  it('opens by the stored progress for 10 minutes after its last word, also after the end', () => {
    expect(
      ownRequestCameraOpen(
        17,
        null,
        { progress: { state: 'printing', received_at: iso(MIN) }, last_job_end: null },
        NOW,
      ),
    ).toBe(true);
    expect(
      ownRequestCameraOpen(
        17,
        null,
        { progress: { state: 'finished', received_at: iso(9 * MIN) }, last_job_end: null },
        NOW,
      ),
    ).toBe(true);
    expect(
      ownRequestCameraOpen(
        17,
        null,
        { progress: { state: 'finished', received_at: iso(11 * MIN) }, last_job_end: null },
        NOW,
      ),
    ).toBe(false);
  });

  it('opens for 10 minutes after the last job ended', () => {
    expect(ownRequestCameraOpen(17, null, { progress: null, last_job_end: iso(5 * MIN) }, NOW)).toBe(true);
    expect(ownRequestCameraOpen(17, null, { progress: null, last_job_end: iso(10 * MIN + 1) }, NOW)).toBe(
      false,
    );
    expect(ownRequestCameraOpen(17, null, none, NOW)).toBe(false);
  });
});

describe('isStatusFresh', () => {
  it('needs the channel and a recent status', () => {
    expect(isStatusFresh(held(status()), true, NOW)).toBe(true);
    expect(isStatusFresh(held(status()), false, NOW)).toBe(false);
    expect(isStatusFresh(held(status(), 91_000), true, NOW)).toBe(false);
    expect(isStatusFresh(null, true, NOW)).toBe(false);
  });
});

describe('camera permissions', () => {
  it('admins and camera.always see always; camera.own only its own', () => {
    expect(canSeeCameraAlways({ role: 'admin', permissions: [] })).toBe(true);
    expect(canSeeCameraAlways({ role: 'user', permissions: [] })).toBe(false);
    const always = { role: 'user' as const, permissions: ['camera.always'] as never[] };
    expect(canSeeCameraAlways(always)).toBe(true);
    expect(canSeeOwnCamera(always)).toBe(true);
    const own = { role: 'user' as const, permissions: ['camera.own'] as never[] };
    expect(canSeeOwnCamera(own)).toBe(true);
    expect(canSeeCameraAlways(own)).toBe(false);
  });
});

describe('BridgeChannelMessageSchema', () => {
  it('reads the bridge messages and refuses other types', () => {
    expect(BridgeChannelMessageSchema.safeParse({ type: 'printer.status', status: status() }).success).toBe(
      true,
    );
    expect(
      BridgeChannelMessageSchema.safeParse({
        type: 'camera.state',
        publishing: true,
        feeds: ['720p'],
        error: null,
      }).success,
    ).toBe(true);
    expect(BridgeChannelMessageSchema.safeParse({ type: 'slicing.request' }).success).toBe(false);
    expect(
      BridgeChannelMessageSchema.safeParse({
        type: 'printer.status',
        status: status({ filament_hex: 'red' }),
      }).success,
    ).toBe(false);
  });
});
