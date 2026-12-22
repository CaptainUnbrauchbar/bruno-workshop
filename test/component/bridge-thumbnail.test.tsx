// The picture of a job in the bridge's queue: some seconds after the upload the bridge replaces the one from the file
// with its own and says so in `thumbnail_version`. The app then loads it once, and the picture before stays until it is
// there. A bridge from before this field is asked as ever.
import { act } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BridgeJob } from '../../src/shared/bridge';
import { BridgeJobCard } from '../../src/client/components/printer/BridgeJobCard';
import { BridgeThumbnail } from '../../src/client/components/printer/BridgeThumbnail';
import { PlateConfirmJobPicker } from '../../src/client/components/printer/PlateConfirmJobPicker';
import { JOB, renderApp, SETTINGS, useLanguage } from './harness';

interface Asked {
  path: string;
  cache: RequestInit['cache'];
  signal: AbortSignal;
  answer: (response: Response) => Promise<void>;
}
let asked: Asked[] = [];
const decode = vi.fn<() => Promise<void>>();
/** The object URLs that are not given back yet, each named after what the bridge sent. */
let urls: string[] = [];

const png = (name: string) => new Response(name, { headers: { 'Content-Type': 'image/png' } });
const job = (changes: Partial<BridgeJob> = {}): BridgeJob => ({ ...JOB, has_thumbnail: true, ...changes });
const picture = () => document.querySelector('img')?.getAttribute('src') ?? null;
const thumbnail = (of: BridgeJob) => <BridgeThumbnail settings={SETTINGS} job={of} alt={of.filename} />;
const show = (ui: ReactElement) => {
  const { rerenderApp, unmount } = renderApp(ui);
  return { again: rerenderApp, unmount };
};

beforeEach(() => {
  useLanguage('en');
  asked = [];
  urls = [];
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init: RequestInit = {}) => {
    return new Promise<Response>((resolve, reject) => {
      const { pathname, search } = new URL(String(input));
      init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      asked.push({
        path: pathname + search,
        cache: init.cache,
        signal: init.signal!,
        answer: (response) =>
          act(async () => {
            resolve(response);
            await new Promise((done) => setTimeout(done, 5));
          }),
      });
    });
  });
  decode.mockReset().mockResolvedValue();
  vi.stubGlobal(
    'Image',
    class {
      src = '';
      decode = decode;
    },
  );
  let count = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    count += 1;
    urls.push(`blob:${count}`);
    return `blob:${count}`;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
    urls = urls.filter((known) => known !== url);
  });
  return () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  };
});

describe('the picture of a job', () => {
  it('is loaded again when its version changes, and the one before stays until then', async () => {
    const { again, unmount } = show(thumbnail(job({ thumbnail_version: 'aaa' })));
    expect(picture()).toBeNull();
    await asked[0]!.answer(png('from the file'));
    expect(picture()).toBe('blob:1');
    const image = document.querySelector('img');

    again(thumbnail(job({ thumbnail_version: 'bbb' })));
    expect(asked.map(({ path }) => path)).toEqual([
      '/api/jobs/7/thumbnail?v=aaa',
      '/api/jobs/7/thumbnail?v=bbb',
    ]);
    expect(picture()).toBe('blob:1');
    expect(urls).toEqual(['blob:1']);
    await asked[1]!.answer(png('drawn'));
    expect(picture()).toBe('blob:2');
    expect(document.querySelector('img')).toBe(image);
    expect(urls).toEqual(['blob:2']);

    unmount();
    expect(urls).toEqual([]);
  });

  it('takes the place of the one before only once it can be painted', async () => {
    const { again } = show(thumbnail(job({ thumbnail_version: 'aaa' })));
    await asked[0]!.answer(png('from the file'));

    let decoded = () => {};
    decode.mockImplementation(() => new Promise<void>((done) => (decoded = done)));
    again(thumbnail(job({ thumbnail_version: 'bbb' })));
    await asked[1]!.answer(png('drawn'));
    expect(picture()).toBe('blob:1');
    await act(async () => decoded());
    expect(picture()).toBe('blob:2');

    decode.mockRejectedValue(new DOMException('not an image', 'EncodingError'));
    again(thumbnail(job({ thumbnail_version: 'ccc' })));
    await asked[2]!.answer(png('broken'));
    expect(picture()).toBe('blob:2');
    expect(urls).toEqual(['blob:2']);
  });

  it('is asked for once per version, however often the queue is read, and kept by the browser', async () => {
    const { again } = show(thumbnail(job({ thumbnail_version: 'aaa' })));
    await asked[0]!.answer(png('drawn'));
    for (let poll = 0; poll < 5; poll += 1)
      again(thumbnail(job({ thumbnail_version: 'aaa', updated_at: `2026-12-22T08:00:0${poll}.000Z` })));
    expect(asked).toHaveLength(1);
    // The bridge has it asked for every time, but under the address of a version it is always the same.
    expect(asked[0]!.cache).toBe('force-cache');
  });

  it('is asked for as ever from a bridge without versions', async () => {
    const { again } = show(thumbnail(job()));
    await asked[0]!.answer(png('from the file'));
    again(thumbnail(job({ updated_at: '2026-12-22T08:00:01.000Z' })));
    expect(asked.map(({ path, cache }) => [path, cache])).toEqual([['/api/jobs/7/thumbnail', undefined]]);
    expect(picture()).toBe('blob:1');
  });

  it('stays when the new one does not come', async () => {
    const { again } = show(thumbnail(job({ thumbnail_version: 'aaa' })));
    await asked[0]!.answer(png('from the file'));
    again(thumbnail(job({ thumbnail_version: 'bbb' })));
    await asked[1]!.answer(new Response('{}', { status: 500 }));
    expect(picture()).toBe('blob:1');
    expect(urls).toEqual(['blob:1']);
  });

  it('is never the one of another job, and goes with the job’s own', async () => {
    const { again } = show(thumbnail(job({ thumbnail_version: 'aaa' })));
    await asked[0]!.answer(png('job 7'));
    again(thumbnail(job({ id: 8, thumbnail_version: 'ccc' })));
    expect(picture()).toBeNull();
    // The answer for a version that is gone meanwhile is not shown.
    again(thumbnail(job({ id: 8, thumbnail_version: 'ddd' })));
    expect(asked[1]!.signal.aborted).toBe(true);
    await asked[2]!.answer(png('job 8'));
    expect(picture()).toBe('blob:2');
    again(thumbnail(job({ id: 8, has_thumbnail: false, thumbnail_version: null })));
    expect(picture()).toBeNull();
    expect(urls).toEqual([]);
    expect(asked).toHaveLength(3);
  });
});

describe('where a job shows its picture', () => {
  const nothing = () => {};
  const card = (of: BridgeJob) => (
    <BridgeJobCard
      job={of}
      queuedCount={1}
      settings={SETTINGS}
      revision={1}
      plugConfigured={false}
      busy={false}
      onRelease={nothing}
      onHold={nothing}
      onCancel={nothing}
      onRequeue={nothing}
      onDelete={nothing}
      onMove={nothing}
      onCheckPreflight={nothing}
    />
  );
  const picker = (of: BridgeJob) => (
    <PlateConfirmJobPicker
      jobs={[of]}
      pickedId={null}
      settings={SETTINGS}
      disabled={false}
      onPick={nothing}
    />
  );

  it.each([
    ['the job card', card],
    ['the choice of the next job', picker],
  ])('%s loads the new one', async (_name, ui) => {
    const { again } = show(ui(job({ thumbnail_version: 'aaa' })));
    await asked[0]!.answer(png('from the file'));
    again(ui(job({ thumbnail_version: 'bbb' })));
    await asked[1]!.answer(png('drawn'));
    expect(asked.map(({ path }) => path)).toEqual([
      '/api/jobs/7/thumbnail?v=aaa',
      '/api/jobs/7/thumbnail?v=bbb',
    ]);
    expect(picture()).toBe('blob:2');
  });
});
