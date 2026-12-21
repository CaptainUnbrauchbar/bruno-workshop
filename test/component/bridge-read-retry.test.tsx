// A read of the bridge after a network error (to-do `app-bridge-first-call-retry`, owner 2026-12-21): a browser can
// drop a call before it reaches the bridge (Firefox, now and then, right after quick reloads), and the queue view
// then showed "The bridge is not reachable" until its next poll 15 s later. A network error is tried again at once,
// twice at most; a refused token is not. The bridge's calls are replaced.
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BRIDGE_READ_RETRIES, BridgeError, bridgeApi, retryBridgeRead } from '../../src/client/api/bridge';
import { BridgeQueueView } from '../../src/client/components/printer/BridgeQueueView';
import type { BridgeQueueOverview } from '../../src/shared/bridge';
import { IDLE, JOB, renderApp, REVISION, SETTINGS, settle } from './harness';

const QUEUE: BridgeQueueOverview = {
  plate: { state: 'clear', since: '2026-12-20T09:00:00.000Z', type: 'textured_plate', last_job_id: null },
  decision: { action: 'wait', reason: 'nothing_released' },
  jobs: [JOB],
};

const network = () => new BridgeError('network', 'network');

const view = () =>
  renderApp(
    <BridgeQueueView settings={SETTINGS} revision={REVISION} snapshot={IDLE} active plugConfigured={false} />,
  );

describe('retryBridgeRead', () => {
  it('tries a network error again, at most BRIDGE_READ_RETRIES times', () => {
    expect(retryBridgeRead(0, network())).toBe(true);
    expect(retryBridgeRead(BRIDGE_READ_RETRIES - 1, network())).toBe(true);
    expect(retryBridgeRead(BRIDGE_READ_RETRIES, network())).toBe(false);
  });

  it('does not try a time-out, an answer of the bridge or another error again', () => {
    expect(retryBridgeRead(0, new BridgeError('timeout', 'timeout'))).toBe(false);
    expect(retryBridgeRead(0, new BridgeError('unauthorized', 'unauthorized', 401))).toBe(false);
    expect(retryBridgeRead(0, new BridgeError('http', 'boom', 500))).toBe(false);
    expect(retryBridgeRead(0, new BridgeError('invalid_response', 'invalid response', 200))).toBe(false);
    expect(retryBridgeRead(0, new Error('bridge not configured'))).toBe(false);
  });
});

describe('the queue view after a dropped first call', () => {
  it('shows the queue, not "unreachable", when the call after the network error goes through', async () => {
    const queue = vi.spyOn(bridgeApi, 'queue').mockRejectedValueOnce(network()).mockResolvedValue(QUEUE);
    vi.spyOn(bridgeApi, 'camera').mockResolvedValue({ available: false });
    view();
    await settle();
    expect(screen.queryByText('The bridge cannot be reached.')).toBeNull();

    await waitFor(() => expect(screen.getByText('bracket.gcode.3mf')).toBeTruthy(), { timeout: 3000 });
    expect(queue).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('The bridge cannot be reached.')).toBeNull();
  });

  it('shows "unreachable" once the retries failed as well', async () => {
    const queue = vi.spyOn(bridgeApi, 'queue').mockRejectedValue(network());
    vi.spyOn(bridgeApi, 'camera').mockResolvedValue({ available: false });
    view();

    await waitFor(() => expect(screen.getByText('The bridge cannot be reached.')).toBeTruthy(), {
      timeout: 3000,
    });
    expect(queue).toHaveBeenCalledTimes(1 + BRIDGE_READ_RETRIES);
  });
});
