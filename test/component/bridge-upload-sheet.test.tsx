// The upload sheet of the bridge's queue (`app-upload-to-bridge`): the steps a person goes through (pick, read the
// plates, choose one, send, wait for the bridge's check) and what the sheet allows in each; the refusals, the
// cancel, and the answer that does not come. The bridge's call is replaced by one the test answers when it likes;
// the files are real `File`s whose ZIP directory holds the plates, so the app reads them as it reads a real one.
import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BridgeError,
  bridgeApi,
  UploadUnconfirmedError,
  type BridgeUploadOptions,
} from '../../src/client/api/bridge';
import { BridgeUploadSheet } from '../../src/client/components/printer/BridgeUploadSheet';
import { dismissToast, getToasts } from '../../src/client/lib/toast';
import { formatBytes } from '../../src/client/lib/format';
import type { BridgeJob } from '../../src/shared/bridge';
import { BRIDGE_UPLOAD_MAX_BYTES } from '../../src/shared/printer';
import { CATALOGS, JOB, renderApp, REVISION, SETTINGS, settle, useLanguage } from './harness';

// --- Files -----------------------------------------------------------------------------------------------------

/** The bytes of a ZIP that is only a central directory: one entry `Metadata/plate_N.gcode` of size 1 per plate. */
function zipOfPlates(plates: number[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const entries = plates.map((n) => encoder.encode(`Metadata/plate_${n}.gcode`));
  const directory = entries.reduce((sum, name) => sum + 46 + name.length, 0);
  const bytes = new Uint8Array(directory + 22);
  const view = new DataView(bytes.buffer);
  let at = 0;
  for (const name of entries) {
    view.setUint32(at, 0x02014b50, true);
    view.setUint32(at + 24, 1, true); // uncompressed size: a sliced plate is not empty
    view.setUint16(at + 28, name.length, true);
    bytes.set(name, at + 46);
    at += 46 + name.length;
  }
  view.setUint32(at, 0x06054b50, true);
  view.setUint16(at + 10, entries.length, true);
  view.setUint32(at + 12, directory, true);
  view.setUint32(at + 16, 0, true);
  return bytes;
}

const sliced = (plates: number[], name = 'bracket.gcode.3mf') =>
  new File([zipOfPlates(plates)], name, { type: 'application/octet-stream' });

/** A file of a size it does not have (the check is on the number). */
function sized(name: string, size: number): File {
  const file = new File(['x'], name);
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

/** A sliced file whose plates are read only when the test says so. */
function slowFile(plates: number[], name: string) {
  const file = sliced(plates, name);
  const real = file.slice.bind(file);
  const waiting: (() => void)[] = [];
  file.slice = (...args: Parameters<Blob['slice']>) => {
    const part = real(...args);
    const read = part.arrayBuffer.bind(part);
    part.arrayBuffer = () => new Promise((resolve) => waiting.push(() => resolve(read())));
    return part;
  };
  // The file is read in two steps (the end of the archive, then its directory): let go until nothing waits.
  const release = () =>
    act(async () => {
      for (let step = 0; step < 4; step += 1) {
        waiting.splice(0).forEach((go) => go());
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    });
  return { file, release };
}

// --- The sheet -------------------------------------------------------------------------------------------------

const onClose = vi.fn<() => void>();
const sheet = (open = true) =>
  renderApp(<BridgeUploadSheet open={open} onClose={onClose} settings={SETTINGS} revision={REVISION} />);
const dialog = () => screen.getByRole('dialog', { name: 'Upload a print file' });
const upload = () => within(dialog()).getByRole('button', { name: 'Upload' }) as HTMLButtonElement;
const pick = async (file: File) => {
  const input = within(dialog()).getByLabelText(/^Choose/) as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
  await settle();
};
const toasts = () => getToasts().map((toast) => [toast.tone, toast.message]);

/** The bridge's answer to an upload, held until the test lets it go. */
function bridgeUploads() {
  const call: { options?: BridgeUploadOptions; filename?: string; plate?: number } = {};
  let settleCall: { resolve: (job: BridgeJob) => void; reject: (error: unknown) => void } | undefined;
  const spy = vi.spyOn(bridgeApi, 'uploadJob').mockImplementation(
    (_settings, request, options = {}) =>
      new Promise<BridgeJob>((resolve, reject) => {
        call.options = options;
        call.filename = request.filename;
        call.plate = request.plate;
        settleCall = { resolve, reject };
        options.signal?.addEventListener('abort', () =>
          reject(new DOMException('The upload was cancelled.', 'AbortError')),
        );
      }),
  );
  return {
    spy,
    call,
    progress: (loaded: number, total: number) =>
      act(async () => call.options?.onProgress?.({ loaded, total })),
    sent: () => act(async () => call.options?.onSent?.()),
    answer: (job: BridgeJob) => act(async () => settleCall?.resolve(job)),
    fail: (error: unknown) => act(async () => settleCall?.reject(error)),
  };
}

beforeEach(() => {
  onClose.mockReset();
  for (const toast of getToasts()) dismissToast(toast.id);
  vi.spyOn(bridgeApi, 'queue').mockResolvedValue({ jobs: [] } as never);
});

describe('before a file is picked', () => {
  it('asks for a file, explains what it takes, and cannot upload yet', async () => {
    sheet();
    await settle();
    expect(within(dialog()).getByText('Choose a .gcode.3mf')).toBeTruthy();
    expect(within(dialog()).getByText('A plate sliced in OrcaSlicer, exported as .gcode.3mf.')).toBeTruthy();
    expect(upload().disabled).toBe(true);
    expect((within(dialog()).getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it('renders nothing while it is closed', () => {
    sheet(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('Choose a .gcode.3mf')).toBeNull();
  });

  it('closes with its cancel button', async () => {
    sheet();
    await settle();
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('the picked file', () => {
  it('says a file that is not sliced is not, and sends nothing', async () => {
    sheet();
    await pick(new File(['x'], 'bracket.3mf'));
    expect(within(dialog()).getByText(/^Not a sliced file: the name must end in \.gcode\.3mf/)).toBeTruthy();
    expect(within(dialog()).getByText('bracket.3mf')).toBeTruthy();
    expect(upload().disabled).toBe(true);
    expect(within(dialog()).getByText('Choose another file')).toBeTruthy();
  });

  it('says a file that is too large is, with the size the bridge takes', async () => {
    sheet();
    await pick(sized('big.gcode.3mf', BRIDGE_UPLOAD_MAX_BYTES + 1));
    const max = formatBytes(BRIDGE_UPLOAD_MAX_BYTES);
    expect(within(dialog()).getByText(`Too large: the bridge takes files up to ${max}.`)).toBeTruthy();
    expect(upload().disabled).toBe(true);
  });

  it('shows the name and size of a good file and lets it go, that it waits on hold in the queue', async () => {
    sheet();
    await pick(sliced([1]));
    expect(within(dialog()).getByText('bracket.gcode.3mf')).toBeTruthy();
    expect(
      within(dialog()).getByText('The job waits on hold in the queue until you release it.'),
    ).toBeTruthy();
    expect(upload().disabled).toBe(false);
  });

  it('shows the only plate of a file, and asks nothing about it', async () => {
    sheet();
    await pick(sliced([2]));
    expect(within(dialog()).getByText('Plate').nextSibling?.textContent).toBe('2');
    expect(within(dialog()).queryByRole('group', { name: 'Plate' })).toBeNull();
    expect(upload().disabled).toBe(false);
  });

  it('asks which plate when the file holds several, and waits for the answer', async () => {
    const bridge = bridgeUploads();
    sheet();
    await pick(sliced([1, 3]));
    const group = within(dialog()).getByRole('group', { name: 'Plate' });
    expect(
      within(dialog()).getByText('The file holds several sliced plates. Choose the one to print.'),
    ).toBeTruthy();
    const options = within(group).getAllByRole('button');
    expect(options.map((o) => o.textContent)).toEqual(['Plate 1', 'Plate 3']);
    expect(options.every((o) => o.getAttribute('aria-pressed') === 'false')).toBe(true);
    expect(upload().disabled).toBe(true);
    fireEvent.click(options[1]!);
    expect(within(group).getByRole('button', { name: 'Plate 3' }).getAttribute('aria-pressed')).toBe('true');
    expect(upload().disabled).toBe(false);
    fireEvent.click(upload());
    await settle();
    expect(bridge.call.plate).toBe(3);
  });

  it('lets a file of unknown plates go: the bridge takes the only plate or says which it needs', async () => {
    const bridge = bridgeUploads();
    sheet();
    await pick(new File(['not a zip at all, nothing to read'], 'odd.gcode.3mf'));
    expect(within(dialog()).queryByText('Plate')).toBeNull();
    expect(upload().disabled).toBe(false);
    fireEvent.click(upload());
    await settle();
    expect(bridge.call.plate).toBeUndefined();
  });

  it('says it reads the plates, and keeps the upload off until it knows', async () => {
    sheet();
    const slow = slowFile([1, 2], 'slow.gcode.3mf');
    await pick(slow.file);
    expect(within(dialog()).getByRole('status').textContent).toBe('Reading the plates …');
    expect(upload().disabled).toBe(true);
    await slow.release();
    expect(within(dialog()).queryByText('Reading the plates …')).toBeNull();
    expect(within(dialog()).getByRole('group', { name: 'Plate' })).toBeTruthy();
  });

  it('drops the plates of a file that was replaced while they were read', async () => {
    sheet();
    const slow = slowFile([1, 2], 'first.gcode.3mf');
    await pick(slow.file);
    await pick(sliced([5], 'second.gcode.3mf'));
    expect(within(dialog()).getByText('Plate').nextSibling?.textContent).toBe('5');
    await slow.release();
    // The late answer of the first file changes nothing.
    expect(within(dialog()).getByText('second.gcode.3mf')).toBeTruthy();
    expect(within(dialog()).getByText('Plate').nextSibling?.textContent).toBe('5');
    expect(within(dialog()).queryByRole('group', { name: 'Plate' })).toBeNull();
  });
});

describe('the upload', () => {
  it('shows the progress, holds the sheet open and can be cancelled, until the whole file is sent', async () => {
    const bridge = bridgeUploads();
    sheet();
    const file = sliced([1]);
    await pick(file);
    fireEvent.click(upload());
    await settle();
    expect(bridge.call.filename).toBe('bracket.gcode.3mf');
    // Started, the size not known yet.
    expect(within(dialog()).getByRole('progressbar', { name: 'Upload' }).hasAttribute('aria-valuenow')).toBe(
      false,
    );
    await bridge.progress(512, 1024);
    const bar = within(dialog()).getByRole('progressbar', { name: 'Upload' });
    expect(bar.getAttribute('aria-valuenow')).toBe('50');
    expect(within(dialog()).getByText('50%')).toBeTruthy();
    expect(within(dialog()).getByText(`${formatBytes(512)} of ${formatBytes(1024)}`)).toBeTruthy();
    // While it is sent: only "Cancel upload", the working button is disabled, the file cannot be changed.
    expect(
      (within(dialog()).getByRole('button', { name: 'Uploading …' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(within(dialog()).getByRole('button', { name: 'Cancel upload' })).toBeTruthy();
    expect(within(dialog()).queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect((within(dialog()).getByLabelText(/^Choose/) as HTMLInputElement).disabled).toBe(true);
    // The close button of the sheet does not close it mid-upload.
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Close' }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says the bridge checks the file once it is sent, and then there is no cancel any more', async () => {
    const bridge = bridgeUploads();
    sheet();
    await pick(sliced([1]));
    fireEvent.click(upload());
    await settle();
    await bridge.progress(1024, 1024);
    await bridge.sent();
    expect(within(dialog()).getByRole('button', { name: 'The bridge checks the file …' })).toBeTruthy();
    expect(within(dialog()).queryByRole('button', { name: 'Cancel upload' })).toBeNull();
    expect(
      within(dialog()).getByText(
        'The whole file has reached the bridge. This step can no longer be cancelled.',
      ),
    ).toBeTruthy();
  });

  it('closes onto the queue with a toast when the bridge queued the file', async () => {
    const bridge = bridgeUploads();
    sheet();
    await pick(sliced([1]));
    fireEvent.click(upload());
    await settle();
    await bridge.sent();
    await bridge.answer({ ...JOB, filename: 'bracket.gcode.3mf' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(toasts()).toEqual([['success', '“bracket.gcode.3mf” is in the queue, on hold.']]);
  });

  it('starts again from nothing after it queued a file (the sheet remembers no file)', async () => {
    const bridge = bridgeUploads();
    const { rerenderApp } = sheet();
    await pick(sliced([1]));
    fireEvent.click(upload());
    await settle();
    await bridge.answer(JOB);
    rerenderApp(<BridgeUploadSheet open={false} onClose={onClose} settings={SETTINGS} revision={REVISION} />);
    rerenderApp(<BridgeUploadSheet open onClose={onClose} settings={SETTINGS} revision={REVISION} />);
    await settle();
    expect(within(dialog()).queryByText('bracket.gcode.3mf')).toBeNull();
    expect(upload().disabled).toBe(true);
  });

  it('shows the bridge’s own refusal and leaves the file to send again', async () => {
    const bridge = bridgeUploads();
    sheet();
    await pick(sliced([1]));
    fireEvent.click(upload());
    await settle();
    await bridge.fail(
      new BridgeError('http', 'The file is not for this printer model.', 422, 'validation_error'),
    );
    const alert = within(dialog()).getByRole('alert');
    expect(within(alert).getByText('The bridge did not queue the file')).toBeTruthy();
    expect(within(alert).getByText('The file is not for this printer model.')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(within(dialog()).getByText('bracket.gcode.3mf')).toBeTruthy();
    expect(upload().disabled).toBe(false);
    // The refusal goes away with the next try.
    fireEvent.click(upload());
    await settle();
    expect(within(dialog()).queryByRole('alert')).toBeNull();
  });

  it('says that nothing was queued after a cancel before the file was sent', async () => {
    const bridge = bridgeUploads();
    sheet();
    await pick(sliced([1]));
    fireEvent.click(upload());
    await settle();
    await bridge.progress(100, 1024);
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel upload' }));
    await settle();
    expect(within(dialog()).getByRole('status').textContent).toBe('Upload cancelled. Nothing was queued.');
    expect(within(dialog()).queryByRole('alert')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(upload().disabled).toBe(false);
  });

  it('closes onto the queue with a long notice when the answer does not come after the file was sent', async () => {
    const bridge = bridgeUploads();
    sheet();
    await pick(sliced([1]));
    fireEvent.click(upload());
    await settle();
    await bridge.sent();
    await bridge.fail(new UploadUnconfirmedError('timeout'));
    expect(onClose).toHaveBeenCalledTimes(1);
    const [notice] = getToasts();
    expect(notice?.message).toBe(
      'The bridge received “bracket.gcode.3mf” but did not answer. It may have queued it anyway: look in the queue before you upload it again.',
    );
    expect(notice?.duration).toBeGreaterThan(8_000);
    // No error box over a sheet that is gone.
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('cancels a running upload when the page is left', async () => {
    const bridge = bridgeUploads();
    const { unmount } = sheet();
    await pick(sliced([1]));
    fireEvent.click(upload());
    await settle();
    unmount();
    expect(bridge.call.options?.signal?.aborted).toBe(true);
  });
});

describe('English and German', () => {
  it.each(['en', 'de'] as const)('says every step in %s, with no missing text', async (lang) => {
    useLanguage(lang);
    const u = CATALOGS[lang].bridgeUpload;
    const bridge = bridgeUploads();
    sheet();
    await settle();
    const box = () => screen.getByRole('dialog', { name: u.title });
    expect(within(box()).getByText(u.choose)).toBeTruthy();
    expect(within(box()).getByText(u.chooseHint)).toBeTruthy();

    await act(async () => {
      fireEvent.change(within(box()).getByLabelText(u.choose), {
        target: { files: [new File(['x'], 'bracket.3mf')] },
      });
    });
    await settle();
    expect(within(box()).getByText(u.notSliced)).toBeTruthy();

    await act(async () => {
      fireEvent.change(within(box()).getByLabelText(u.chooseAnother), {
        target: { files: [sliced([1, 2])] },
      });
    });
    await settle();
    expect(within(box()).getByText(u.plateChooseHint)).toBeTruthy();
    fireEvent.click(within(box()).getByRole('button', { name: u.plateOption('2') }));
    expect(within(box()).getByText(u.onHoldHint)).toBeTruthy();
    fireEvent.click(within(box()).getByRole('button', { name: u.submit }));
    await settle();
    await bridge.progress(1, 4);
    expect(within(box()).getByRole('progressbar', { name: u.progressLabel })).toBeTruthy();
    expect(within(box()).getByRole('button', { name: u.cancelUpload })).toBeTruthy();
    expect(within(box()).getByRole('button', { name: u.uploading })).toBeTruthy();
    await bridge.sent();
    expect(within(box()).getByRole('button', { name: u.checking })).toBeTruthy();
    expect(within(box()).getByText(u.checkingHint)).toBeTruthy();
    await bridge.fail(new BridgeError('http', 'Nein.', 422, 'validation_error'));
    expect(within(box()).getByText(u.refused)).toBeTruthy();
    expect(box().textContent).not.toMatch(/undefined|\[object|NaN/);
  });
});
