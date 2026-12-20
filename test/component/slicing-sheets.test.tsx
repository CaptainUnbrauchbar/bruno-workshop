// The slicing view's sheets (AP-61): the check step never releases anything itself – it leads to the queue while the
// result waits on hold, says so when the job moved on or is gone – and the plate picker the bridge needs for slicing.
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Slicing } from '../../src/shared/bridgeSlicing';
import { PlatePicker } from '../../src/client/components/slicing/PlatePicker';
import { SlicingCheck, SlicingProgress } from '../../src/client/components/slicing/SlicingSheets';
import type { SpoolOption } from '../../src/client/lib/slicing';
import type { BridgeSlot } from '../../src/shared/bridge';
import { renderApp, useLanguage } from './harness';

const DONE: Slicing = {
  id: 's1',
  request_id: 9,
  file_id: 1,
  filename: 'hook.stl',
  status: 'done',
  status_since: '2026-12-20T17:37:01Z',
  created_at: '2026-12-20T17:37:00Z',
  ended_at: '2026-12-20T17:37:01Z',
  profile: { id: 'server:p', name: 'p' },
  target: { kind: 'ams', unit: 0, slot: 0 },
  spool_id: null,
  filament: null,
  rotate: { x: 0, y: 0, z: 0 },
  orient: false,
  plate_type: 'textured_plate',
  fetched_bytes: null,
  total_bytes: 1884,
  error: null,
  warnings: [],
  job_id: 6,
  result: {
    print_time_seconds: 3120,
    filament_grams: 90.1,
    support_grams: 0.9,
    filament_meters: 29.8,
    layer_count: 480,
    preview: true,
  },
};

const SPOOL: SpoolOption = {
  key: '0/0',
  target: { kind: 'ams', unit: 0, slot: 0 },
  slot: { in_use: false } as unknown as BridgeSlot,
  external: false,
  name: 'PLA',
  material: 'PLA',
  colorHex: '#FFFFFFFF',
  grams: 40,
  empty: false,
};

function check(props: Partial<Parameters<typeof SlicingCheck>[0]> = {}) {
  const onOtherSpool = vi.fn();
  renderApp(
    <SlicingCheck
      slicing={DONE}
      spool={SPOOL}
      spoolLabel="A1"
      profileTitle="0.20 mm High Quality"
      profileSupports="Tree supports"
      short={null}
      mock={false}
      jobState="on_hold"
      onOtherSpool={onOtherSpool}
      {...props}
    />,
  );
  return { onOtherSpool };
}

describe('SlicingCheck', () => {
  it('leads to the queue while the result waits on hold, and starts nothing itself', () => {
    check();
    expect(screen.getByText('52 min')).toBeTruthy();
    expect(screen.getByText('0.20 mm High Quality')).toBeTruthy();
    expect(screen.getByText('Tree supports · 480 layers')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Release in the queue' });
    expect(link.getAttribute('href')).toBe('/admin/printer?tab=queue');
    expect(screen.queryByRole('button', { name: /start|print/i })).toBeNull();
  });

  it('says when the job moved on or is gone', () => {
    check({ jobState: 'moved_on' });
    expect(screen.getByText('No longer on hold: released or printed since.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Release in the queue' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Open the queue' })).toBeTruthy();
  });

  it('says when the job is gone', () => {
    check({ jobState: 'gone' });
    expect(screen.getByText('Its job is no longer in the queue.')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows a kept job as one line, without its code', () => {
    check({
      slicing: {
        ...DONE,
        replaces_job_id: 5,
        warnings: [
          {
            code: 'replaced_job_kept',
            message: 'The earlier job was released meanwhile and stays.',
            detail: 'released',
          },
          { code: 'slicer_warning', message: 'OrcaSlicer warns.', detail: 'Floating parts in hook.stl' },
        ],
      },
    });
    expect(screen.getByText('The earlier job was released meanwhile and stays.')).toBeTruthy();
    expect(screen.queryByText('released')).toBeNull();
    expect(screen.getByText('Floating parts in hook.stl')).toBeTruthy();
  });

  it('only warns about a short spool and offers another', () => {
    const { onOtherSpool } = check({ short: { left: 40, needed: 90.1 } });
    expect(screen.getByText('Spool runs short')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Release in the queue' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Other spool' }));
    expect(onOtherSpool).toHaveBeenCalledTimes(1);
  });
});

describe('SlicingProgress', () => {
  it('shows the state and the time since it began, and cannot cancel while importing', () => {
    const onCancel = vi.fn();
    const now = Date.parse('2026-12-20T17:37:43Z');
    renderApp(
      <SlicingProgress
        slicing={{
          ...DONE,
          status: 'importing',
          status_since: '2026-12-20T17:37:01Z',
          job_id: null,
          result: null,
        }}
        now={now}
        onCancel={onCancel}
        cancelling={false}
      />,
    );
    expect(screen.getAllByText('0:42').length).toBeGreaterThan(0);
    expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('PlatePicker', () => {
  it('asks for the plate while none is set and hands on the choice', () => {
    const onChange = vi.fn();
    renderApp(<PlatePicker value={null} pending={false} onChange={onChange} row />);
    expect(screen.getByText('The model is sliced for the plate on the bed: set it first.')).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Plate' }), {
      target: { value: 'textured_plate' },
    });
    expect(onChange).toHaveBeenCalledWith('textured_plate');
  });

  it('shows the plate that is set, in German too', () => {
    useLanguage('de');
    renderApp(<PlatePicker value="cool_plate" pending={false} onChange={() => {}} />);
    const select = screen.getByRole('combobox', { name: 'Platte' }) as HTMLSelectElement;
    expect(select.value).toBe('cool_plate');
    expect(screen.queryByText(/stell sie zuerst ein/)).toBeNull();
  });
});
