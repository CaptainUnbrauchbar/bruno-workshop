import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BridgeError,
  bridgeApi,
  UploadUnconfirmedError,
  type UploadXhr,
} from '../../../src/client/api/bridge';
import {
  isSlicedFileName,
  plateChoice,
  plateToSend,
  readSlicedPlates,
  uploadBytes,
  uploadFileProblem,
  uploadPercent,
} from '../../../src/client/lib/bridgeUpload';
import type { BridgeJob } from '../../../src/shared/bridge';
import { BRIDGE_UPLOAD_MAX_BYTES } from '../../../src/shared/printer';

const TOKEN = 'test-token-'.padEnd(43, 'x');
const SETTINGS = { url: 'https://bridge.example.net', token: TOKEN };

// --- A minimal ZIP writer: stored entries, local headers, central directory, end record ---------------------------

interface Entry {
  name: string;
  data: Uint8Array;
}

function zip(entries: Entry[], comment = ''): Uint8Array {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint32(18, entry.data.length, true);
    local.setUint32(22, entry.data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, entry.data);

    const header = new DataView(new ArrayBuffer(46));
    header.setUint32(0, 0x02014b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 20, true);
    header.setUint32(20, entry.data.length, true);
    header.setUint32(24, entry.data.length, true);
    header.setUint16(28, name.length, true);
    header.setUint32(42, offset, true);
    central.push(new Uint8Array(header.buffer), name);
    offset += 30 + name.length + entry.data.length;
  }
  const centralSize = central.reduce((n, part) => n + part.length, 0);
  const commentBytes = encoder.encode(comment);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  end.setUint16(20, commentBytes.length, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer), commentBytes];
  const out = new Uint8Array(all.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of all) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const text = (value: string) => new TextEncoder().encode(value);
const blob = (bytes: Uint8Array) => new Blob([bytes]);

describe('checks before an upload', () => {
  it('takes only sliced files by their name', () => {
    expect(isSlicedFileName('bracket.gcode.3mf')).toBe(true);
    expect(isSlicedFileName('Bracket.GCODE.3MF')).toBe(true);
    expect(isSlicedFileName(' bracket.gcode.3mf ')).toBe(true);
    expect(isSlicedFileName('bracket.3mf')).toBe(false);
    expect(isSlicedFileName('bracket.gcode')).toBe(false);
    expect(isSlicedFileName('bracket.gcode.3mf.zip')).toBe(false);
    expect(isSlicedFileName('document:1234')).toBe(false);
  });

  it('refuses a file over the bridge limit before sending it', () => {
    expect(uploadFileProblem({ name: 'a.gcode.3mf', size: 1024 })).toBeNull();
    expect(uploadFileProblem({ name: 'a.gcode.3mf', size: BRIDGE_UPLOAD_MAX_BYTES })).toBeNull();
    expect(uploadFileProblem({ name: 'a.gcode.3mf', size: BRIDGE_UPLOAD_MAX_BYTES + 1 })).toBe('too_large');
    expect(uploadFileProblem({ name: 'a.3mf', size: BRIDGE_UPLOAD_MAX_BYTES + 1 })).toBe('not_sliced');
  });
});

describe('readSlicedPlates', () => {
  const gcode = text('; plate\nG28\n');

  it('reads the sliced plates from the central directory, sorted', async () => {
    const file = zip([
      { name: '[Content_Types].xml', data: text('<Types/>') },
      { name: 'Metadata/plate_3.gcode', data: gcode },
      { name: 'Metadata/plate_3.gcode.md5', data: text('A'.repeat(32)) },
      { name: 'Metadata/plate_1.gcode', data: gcode },
      { name: 'Metadata/plate_1.png', data: text('png') },
      { name: 'Metadata/plate_10.gcode', data: gcode },
      { name: 'Metadata/slice_info.config', data: text('<config/>') },
    ]);
    expect(await readSlicedPlates(blob(file))).toEqual([1, 3, 10]);
  });

  it('reads paths the way the bridge does and skips empty or odd entries', async () => {
    const file = zip([
      { name: 'Metadata\\plate_2.gcode', data: gcode },
      { name: './Metadata/plate_4.gcode', data: gcode },
      { name: 'Metadata/plate_5.gcode', data: new Uint8Array(0) },
      { name: 'Metadata/plate_0.gcode', data: gcode },
      { name: 'Metadata/../plate_6.gcode', data: gcode },
      { name: 'Other/plate_7.gcode', data: gcode },
    ]);
    expect(await readSlicedPlates(blob(file))).toEqual([2, 4]);
  });

  it('finds the end record behind an archive comment', async () => {
    const file = zip([{ name: 'Metadata/plate_2.gcode', data: gcode }], 'sliced by a slicer');
    expect(await readSlicedPlates(blob(file))).toEqual([2]);
  });

  it('gives an empty list for an archive without a sliced plate', async () => {
    expect(await readSlicedPlates(blob(zip([{ name: '3D/3dmodel.model', data: text('<model/>') }])))).toEqual(
      [],
    );
  });

  it('gives null when the file cannot be read as a ZIP', async () => {
    expect(await readSlicedPlates(blob(new Uint8Array(0)))).toBeNull();
    expect(await readSlicedPlates(blob(text('not a zip at all, just some text to read')))).toBeNull();
    const file = zip([{ name: 'Metadata/plate_1.gcode', data: gcode }]);
    // The central directory cut off, the end record kept.
    const broken = new Uint8Array(file);
    const view = new DataView(broken.buffer);
    view.setUint32(broken.length - 22 + 12, 4000, true);
    expect(await readSlicedPlates(blob(broken))).toBeNull();
    // ZIP64 keeps the real values elsewhere.
    view.setUint32(broken.length - 22 + 16, 0xffffffff, true);
    expect(await readSlicedPlates(blob(broken))).toBeNull();
  });
});

describe('plate choice', () => {
  it('asks only when the file holds several plates', () => {
    expect(plateChoice(null)).toEqual({ kind: 'unknown' });
    expect(plateChoice([])).toEqual({ kind: 'unknown' });
    expect(plateChoice([2])).toEqual({ kind: 'single', plate: 2 });
    expect(plateChoice([1, 3])).toEqual({ kind: 'choose', plates: [1, 3] });
  });

  it('sends a plate only for a choice among several', () => {
    expect(plateToSend({ kind: 'unknown' }, null)).toBeUndefined();
    expect(plateToSend({ kind: 'single', plate: 2 }, 2)).toBeUndefined();
    expect(plateToSend({ kind: 'choose', plates: [1, 3] }, null)).toBeUndefined();
    expect(plateToSend({ kind: 'choose', plates: [1, 3] }, 2)).toBeUndefined();
    expect(plateToSend({ kind: 'choose', plates: [1, 3] }, 3)).toBe(3);
  });
});

describe('upload progress', () => {
  it('counts whole percent once the total is known', () => {
    expect(uploadPercent({ loaded: 0, total: 0 })).toBeNull();
    expect(uploadPercent({ loaded: 0, total: 200 })).toBe(0);
    expect(uploadPercent({ loaded: 199, total: 200 })).toBe(99);
    expect(uploadPercent({ loaded: 200, total: 200 })).toBe(100);
    expect(uploadPercent({ loaded: 300, total: 200 })).toBe(100);
  });

  it('shows sent and total bytes, the file size while the total is unknown', () => {
    const mb = 1024 * 1024;
    expect(uploadBytes({ loaded: 12.3 * mb, total: 29.1 * mb }, 29 * mb, 'en')).toEqual({
      sent: '12.3 MB',
      total: '29.1 MB',
    });
    expect(uploadBytes({ loaded: 12.3 * mb, total: 29.1 * mb }, 29 * mb, 'de')).toEqual({
      sent: '12,3 MB',
      total: '29,1 MB',
    });
    expect(uploadBytes({ loaded: 0, total: 0 }, 2 * mb, 'en')).toEqual({ sent: '0 B', total: '2 MB' });
  });
});

// --- The upload itself, against a fake XMLHttpRequest --------------------------------------------------------

const JOB: BridgeJob = {
  id: 7,
  request_id: null,
  filename: 'bracket.gcode.3mf',
  plate: 2,
  status: 'QUEUED',
  queue_position: 1,
  on_hold: true,
  preflight: 'pending',
  cancel_requested: false,
  failure_reason: null,
  outcome: null,
  requeued_from: null,
  has_thumbnail: true,
  estimated_time_s: 600,
  weight_grams: 12,
  plate_type: 'textured_plate',
  nozzle_diameter: 0.4,
  printer_model_id: 'N7',
  printer_model: 'Bambu Lab P2S',
  md5: null,
  filaments: [],
  objects: [],
  created_at: '2026-12-18T10:00:00.000Z',
  updated_at: '2026-12-18T10:00:00.000Z',
  started_at: null,
  finished_at: null,
  preflight_result: null,
  hold_reason: null,
};

class FakeXhr implements UploadXhr {
  method = '';
  url = '';
  headers: Record<string, string> = {};
  body: FormData | null = null;
  aborted = false;
  withCredentials = true;
  status = 0;
  responseText = '';
  readonly upload: UploadXhr['upload'] = { onprogress: null, onload: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send(body: FormData) {
    this.body = body;
  }
  abort() {
    this.aborted = true;
    this.onabort?.();
  }
  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ loaded, total, lengthComputable: total > 0 });
  }
  answer(status: number, body: unknown) {
    this.upload.onload?.();
    this.status = status;
    this.responseText = typeof body === 'string' ? body : JSON.stringify(body);
    this.onload?.();
  }
}

function fakeXhr() {
  const xhr = new FakeXhr();
  return { xhr, create: () => xhr };
}

const file = () => new Blob([text('zip bytes')]);

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the upload to fail');
}

describe('bridgeApi.uploadJob', () => {
  afterEach(() => vi.useRealTimers());
  afterEach(() => vi.unstubAllGlobals());

  it('says that the browser blocks the local network when nothing went out', async () => {
    vi.stubGlobal('location', { hostname: 'queue.example.org' });
    vi.stubGlobal('navigator', { permissions: { query: () => Promise.resolve({ state: 'denied' }) } });
    const { xhr, create } = fakeXhr();
    const done = failure(
      bridgeApi.uploadJob(SETTINGS, { file: file(), filename: 'a.gcode.3mf', plate: 1 }, { xhr: create }),
    );
    xhr.onerror?.();
    expect(await done).toMatchObject({ kind: 'network', localNetwork: 'denied' });
  });

  it('posts the file and the plate with the token and the language, without cookies', async () => {
    const { xhr, create } = fakeXhr();
    const progress: { loaded: number; total: number }[] = [];
    let sent = false;
    const done = bridgeApi.uploadJob(
      SETTINGS,
      { file: file(), filename: 'bracket.gcode.3mf', plate: 2 },
      { xhr: create, language: 'de', onProgress: (p) => progress.push(p), onSent: () => (sent = true) },
    );
    expect(xhr.method).toBe('POST');
    expect(xhr.url).toBe('https://bridge.example.net/api/jobs');
    expect(xhr.withCredentials).toBe(false);
    expect(xhr.headers).toEqual({
      Accept: 'application/json',
      'Accept-Language': 'de',
      Authorization: `Bearer ${TOKEN}`,
    });
    expect(xhr.body?.get('plate')).toBe('2');
    expect(xhr.body?.has('request_id')).toBe(false);
    const part = xhr.body?.get('file');
    expect(part).toBeInstanceOf(Blob);
    expect((part as File).name).toBe('bracket.gcode.3mf');

    xhr.progress(10, 0);
    xhr.progress(50, 100);
    xhr.answer(201, JOB);
    expect(await done).toEqual(JOB);
    expect(progress).toEqual([
      { loaded: 10, total: 0 },
      { loaded: 50, total: 100 },
    ]);
    expect(sent).toBe(true);
  });

  it('leaves the plate out when none is given and sends the request id', async () => {
    const { xhr, create } = fakeXhr();
    const done = bridgeApi.uploadJob(
      SETTINGS,
      { file: file(), filename: 'a.gcode.3mf', requestId: 12 },
      { xhr: create },
    );
    expect(xhr.body?.has('plate')).toBe(false);
    expect(xhr.body?.get('request_id')).toBe('12');
    xhr.answer(201, JOB);
    await done;
  });

  it('turns a refusal into a BridgeError with the bridge’s own message', async () => {
    const { xhr, create } = fakeXhr();
    const done = bridgeApi.uploadJob(SETTINGS, { file: file(), filename: 'a.gcode.3mf' }, { xhr: create });
    xhr.answer(400, { error: { code: 'validation_error', message: 'Diese Datei ist nicht geslict.' } });
    const error = await failure(done);
    expect(error).toBeInstanceOf(BridgeError);
    expect(error).toMatchObject({
      kind: 'http',
      status: 400,
      code: 'validation_error',
      message: 'Diese Datei ist nicht geslict.',
    });
  });

  it('tells a refused token, a foreign answer and an answer that is no job apart', async () => {
    for (const [status, body, kind] of [
      [401, { error: { code: 'unauthorized', message: 'no' } }, 'unauthorized'],
      [403, { error: { code: 'forbidden', message: 'no' } }, 'forbidden'],
      [502, '<html>Bad gateway</html>', 'invalid_response'],
      [201, { id: 'x' }, 'invalid_response'],
    ] as const) {
      const { xhr, create } = fakeXhr();
      const done = bridgeApi.uploadJob(SETTINGS, { file: file(), filename: 'a.gcode.3mf' }, { xhr: create });
      xhr.answer(status, body);
      expect(await failure(done)).toMatchObject({ kind, status });
    }
  });

  it('reports no answer at all as network', async () => {
    const { xhr, create } = fakeXhr();
    const done = bridgeApi.uploadJob(SETTINGS, { file: file(), filename: 'a.gcode.3mf' }, { xhr: create });
    xhr.onerror?.();
    expect(await failure(done)).toMatchObject({ kind: 'network' });
  });

  it('cancels through the signal with an AbortError', async () => {
    const { xhr, create } = fakeXhr();
    const controller = new AbortController();
    const done = bridgeApi.uploadJob(
      SETTINGS,
      { file: file(), filename: 'a.gcode.3mf' },
      { xhr: create, signal: controller.signal },
    );
    xhr.progress(10, 100);
    controller.abort();
    const error = await failure(done);
    expect(error).toBeInstanceOf(DOMException);
    expect((error as DOMException).name).toBe('AbortError');
    expect(xhr.aborted).toBe(true);
  });

  it('does not start when the signal is aborted already', async () => {
    const { xhr, create } = fakeXhr();
    const controller = new AbortController();
    controller.abort();
    const error = await failure(
      bridgeApi.uploadJob(
        SETTINGS,
        { file: file(), filename: 'a.gcode.3mf' },
        { xhr: create, signal: controller.signal },
      ),
    );
    expect((error as DOMException).name).toBe('AbortError');
    expect(xhr.method).toBe('');
  });

  it('times out only when nothing moves for the stall time', async () => {
    vi.useFakeTimers();
    const { xhr, create } = fakeXhr();
    const done = bridgeApi.uploadJob(
      SETTINGS,
      { file: file(), filename: 'a.gcode.3mf' },
      { xhr: create, stallMs: 1000 },
    );
    const settled = failure(done);
    for (let step = 1; step <= 5; step += 1) {
      vi.advanceTimersByTime(900);
      xhr.progress(step * 10, 100);
    }
    expect(xhr.aborted).toBe(false);
    vi.advanceTimersByTime(1000);
    const error = await settled;
    expect(error).toBeInstanceOf(BridgeError);
    expect(error).toMatchObject({ kind: 'timeout' });
    expect(xhr.aborted).toBe(true);
  });

  it('once the file is sent, a time-out says the bridge may have queued it', async () => {
    vi.useFakeTimers();
    const { xhr, create } = fakeXhr();
    let sent = false;
    const done = bridgeApi.uploadJob(
      SETTINGS,
      { file: file(), filename: 'a.gcode.3mf' },
      { xhr: create, stallMs: 1000, onSent: () => (sent = true) },
    );
    const settled = failure(done);
    xhr.progress(100, 100);
    xhr.upload.onload?.();
    expect(sent).toBe(true);
    vi.advanceTimersByTime(999);
    expect(xhr.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    const error = await settled;
    expect(error).toBeInstanceOf(UploadUnconfirmedError);
    expect(error).not.toBeInstanceOf(BridgeError);
    expect(error).toMatchObject({ reason: 'timeout' });
    expect(xhr.aborted).toBe(true);
  });

  it('once the file is sent, a lost connection or a cancel is no "nothing was queued" either', async () => {
    const lost = fakeXhr();
    const lostDone = bridgeApi.uploadJob(
      SETTINGS,
      { file: file(), filename: 'a.gcode.3mf' },
      { xhr: lost.create },
    );
    lost.xhr.upload.onload?.();
    lost.xhr.onerror?.();
    expect(await failure(lostDone)).toMatchObject({ name: 'UploadUnconfirmedError', reason: 'network' });

    const left = fakeXhr();
    const controller = new AbortController();
    const leftDone = bridgeApi.uploadJob(
      SETTINGS,
      { file: file(), filename: 'a.gcode.3mf' },
      { xhr: left.create, signal: controller.signal },
    );
    left.xhr.upload.onload?.();
    controller.abort();
    const error = await failure(leftDone);
    expect(error).toBeInstanceOf(UploadUnconfirmedError);
    expect(error).toMatchObject({ reason: 'cancelled' });
    expect(left.xhr.aborted).toBe(true);
  });

  it('counts the file as sent with the last progress event, before the upload’s load event', async () => {
    const { xhr, create } = fakeXhr();
    const controller = new AbortController();
    let sentCalls = 0;
    const done = bridgeApi.uploadJob(
      SETTINGS,
      { file: file(), filename: 'a.gcode.3mf' },
      {
        xhr: create,
        signal: controller.signal,
        onSent: () => (sentCalls += 1),
        // A cancel issued inside the final progress event: the bridge has every byte by then.
        onProgress: ({ loaded, total }) => {
          if (total > 0 && loaded >= total) controller.abort();
        },
      },
    );
    xhr.progress(60, 100);
    expect(sentCalls).toBe(0);
    xhr.progress(100, 100);
    expect(sentCalls).toBe(1);
    xhr.upload.onload?.();
    expect(sentCalls).toBe(1);
    const error = await failure(done);
    expect(error).toBeInstanceOf(UploadUnconfirmedError);
    expect(error).toMatchObject({ reason: 'cancelled' });
  });

  it('still takes the bridge’s answer after the file is sent, a job or a refusal', async () => {
    const ok = fakeXhr();
    const okDone = bridgeApi.uploadJob(
      SETTINGS,
      { file: file(), filename: 'a.gcode.3mf' },
      { xhr: ok.create },
    );
    ok.xhr.upload.onload?.();
    ok.xhr.answer(201, JOB);
    expect(await okDone).toEqual(JOB);

    const refused = fakeXhr();
    const refusedDone = bridgeApi.uploadJob(
      SETTINGS,
      { file: file(), filename: 'a.gcode.3mf' },
      { xhr: refused.create },
    );
    refused.xhr.upload.onload?.();
    refused.xhr.answer(400, { error: { code: 'validation_error', message: 'Platte fehlt.' } });
    expect(await failure(refusedDone)).toMatchObject({ kind: 'http', message: 'Platte fehlt.' });
  });
});
