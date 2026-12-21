// The camera for people who are not admins (camera for friends): when the camera shows on the page of a person's own
// request, who gets the Camera tab and may open its page, and what the camera page tells about a print – never
// whose it is, unless it is the viewer's own.
import { describe, expect, it } from 'vitest';
import { canOpen, CAMERA_PATH, isCameraPath } from '../../../src/client/lib/access';
import {
  CAMERA_AFTER_END_MS,
  cameraPrint,
  cameraStatusView,
  canWatchRequest,
  filamentOfRequest,
  hasCameraTab,
  requestCameraWindow,
} from '../../../src/client/lib/liveCamera';
import type { Permission } from '../../../src/shared/permissions';
import type { CameraStatus } from '../../../src/shared/realtimeCamera';

const person = (...permissions: Permission[]) => ({ id: 3, role: 'user' as const, permissions });
const ADMIN = { id: 1, role: 'admin' as const, permissions: [] as Permission[] };
const NOBODY = person();
const OWN = person('camera.own');
const ALWAYS = person('camera.always');

const NOW = Date.parse('2026-12-21T15:00:00Z');
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const request = (overrides: Record<string, unknown> = {}) => ({
  printer: '3d' as const,
  status: 'queued' as const,
  finished_at: null,
  ...overrides,
});

describe('the camera on the page of an own request', () => {
  it('shows while the print prepares, prints or pauses', () => {
    for (const phase of ['preparing', 'printing', 'paused'] as const) {
      expect(requestCameraWindow(request(), phase, NOW)).toEqual({ open: true, until: null });
    }
  });

  it('shows while the request prints, also when the printer is silent or between two plates', () => {
    for (const phase of ['stale', 'finished', null] as const) {
      expect(requestCameraWindow(request({ status: 'printing' }), phase, NOW).open).toBe(true);
    }
  });

  it('stays until ten minutes after the print ended, then closes – and says when', () => {
    const done = request({ status: 'done', finished_at: minutesAgo(4) });
    expect(requestCameraWindow(done, null, NOW)).toEqual({
      open: true,
      until: NOW - 4 * 60_000 + CAMERA_AFTER_END_MS,
    });
    expect(
      requestCameraWindow(request({ status: 'done', finished_at: minutesAgo(10) }), null, NOW).open,
    ).toBe(false);
  });

  it('counts the latest end the page knows: a machine job that ended after the request was marked done', () => {
    const job = request({
      status: 'queued',
      finished_at: null,
      machine: { jobs: [{ ended_at: minutesAgo(30) }, { ended_at: minutesAgo(2) }, { ended_at: null }] },
    });
    expect(requestCameraWindow(job, null, NOW).open).toBe(true);
    expect(
      requestCameraWindow(request({ machine: { jobs: [{ ended_at: minutesAgo(12) }] } }), null, NOW).open,
    ).toBe(false);
  });

  it('never for a waiting request that has not printed, a paper request, a rejected or picked-up one', () => {
    expect(requestCameraWindow(request(), null, NOW).open).toBe(false);
    expect(requestCameraWindow(request({ printer: 'paper', status: 'printing' }), 'printing', NOW).open).toBe(
      false,
    );
    for (const status of ['rejected', 'picked_up']) {
      expect(requestCameraWindow(request({ status, finished_at: minutesAgo(1) }), null, NOW).open).toBe(
        false,
      );
    }
  });

  it('is for the owner with camera.own or camera.always; not for others, not for admins (printer view)', () => {
    const mine = { user_id: 3 };
    expect(canWatchRequest(OWN, mine)).toBe(true);
    expect(canWatchRequest(ALWAYS, mine)).toBe(true);
    expect(canWatchRequest(NOBODY, mine)).toBe(false);
    expect(canWatchRequest(OWN, { user_id: 4 })).toBe(false);
    expect(canWatchRequest(ADMIN, { user_id: 1 })).toBe(false);
  });
});

describe('the Camera tab', () => {
  it('is for camera.always only, and not for admins, who have the printer tab', () => {
    expect(hasCameraTab(ALWAYS)).toBe(true);
    expect(hasCameraTab(OWN)).toBe(false);
    expect(hasCameraTab(NOBODY)).toBe(false);
    expect(hasCameraTab(ADMIN)).toBe(false);
  });

  it('its page opens for camera.always and admins; everybody else gets the notice', () => {
    expect(CAMERA_PATH).toBe('/camera');
    expect(isCameraPath('/camera')).toBe(true);
    expect(isCameraPath('/camera/')).toBe(true);
    expect(isCameraPath('/cameras')).toBe(false);
    expect(canOpen(ALWAYS, '/camera')).toBe(true);
    expect(canOpen(ADMIN, '/camera')).toBe(true);
    expect(canOpen(OWN, '/camera')).toBe(false);
    expect(canOpen(NOBODY, '/camera')).toBe(false);
    // The rule changes nothing else.
    expect(canOpen(ALWAYS, '/admin')).toBe(false);
    expect(canOpen(NOBODY, '/job/5')).toBe(true);
  });
});

const STATUS: CameraStatus = {
  state: 'printing',
  percent: 64,
  layer: 76,
  total_layers: 120,
  remaining_minutes: 80,
  expected_end_at: '2026-12-21T16:20:00Z',
  filament_hex: '#D9822B',
  own_request_id: null,
  live: true,
  captured_at: '2026-12-21T14:59:50Z',
  updated_at: '2026-12-21T14:59:52Z',
  stale: false,
};

describe('what the camera page says about the print', () => {
  it('someone else’s print: that one runs, nothing more', () => {
    expect(cameraPrint(STATUS)).toEqual({ kind: 'other' });
  });

  it('the viewer’s own print: which request', () => {
    expect(cameraPrint({ ...STATUS, own_request_id: 7 })).toEqual({ kind: 'own', requestId: 7 });
  });

  it('idle and offline say so, with no figures', () => {
    for (const state of ['idle', 'offline'] as const) {
      expect(cameraPrint({ ...STATUS, state })).toEqual({ kind: state });
      expect(cameraStatusView({ ...STATUS, state }, NOW)).toBeNull();
    }
  });

  it('the figures of a running print as the progress card takes them', () => {
    expect(cameraStatusView(STATUS, NOW)).toEqual({
      phase: 'printing',
      percent: 64,
      layer: { current: 76, total: 120 },
      remainingMinutes: 80,
      expectedEndAt: '2026-12-21T16:20:00Z',
      reportedAt: '2026-12-21T14:59:50Z',
      plate: null,
      platesDone: 0,
    });
  });

  it('“as of” is when the printer read the values; when it says none, when the app got them, else the answer', () => {
    expect(cameraStatusView({ ...STATUS, captured_at: null }, NOW)?.reportedAt).toBe('2026-12-21T14:59:52Z');
    expect(cameraStatusView({ ...STATUS, captured_at: null, updated_at: null }, NOW)?.reportedAt).toBe(
      '2026-12-21T15:00:00.000Z',
    );
  });

  it('old values (stale): no figures, no state of the print, no colour – only when the printer last reported', () => {
    const stale = { ...STATUS, stale: true, own_request_id: 7 };
    expect(cameraPrint(stale)).toEqual({ kind: 'stale', reportedAt: '2026-12-21T14:59:50Z' });
    expect(cameraStatusView(stale, NOW)).toBeNull();
    expect(filamentOfRequest(stale, 7)).toBeNull();
    // Offline says offline, also when stale.
    expect(cameraPrint({ ...stale, state: 'offline' })).toEqual({ kind: 'offline' });
  });

  it('a paused print has no end; a preparing one no figure', () => {
    const paused = cameraStatusView({ ...STATUS, state: 'paused' }, NOW);
    expect(paused).toMatchObject({
      phase: 'paused',
      percent: 64,
      remainingMinutes: null,
      expectedEndAt: null,
    });
    expect(cameraStatusView({ ...STATUS, state: 'preparing' }, NOW)).toMatchObject({
      phase: 'preparing',
      percent: null,
    });
  });

  it('the filament colour on a request’s page only when the print is that request', () => {
    expect(filamentOfRequest({ ...STATUS, own_request_id: 7 }, 7)).toBe('#D9822B');
    expect(filamentOfRequest({ ...STATUS, own_request_id: 8 }, 7)).toBeNull();
    expect(filamentOfRequest(STATUS, 7)).toBeNull();
    expect(filamentOfRequest(undefined, 7)).toBeNull();
  });
});
