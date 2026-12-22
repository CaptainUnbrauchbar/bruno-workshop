// The 3D preview of a file: a 3MF project is read by the reader of the slicing pages, in its worker, shows its cut-outs
// see-through with their legend and does not count them as material; one the reader refuses or that is too large says so
// in a line. An STL goes to the viewer as before. The worker is replaced by the reader itself, WebGL by a renderer
// that keeps the scene it is given.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Mesh, type Material, type Object3D } from 'three';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { exampleProject } from '../../src/shared/example-projects';
import { FilePicker, type PendingFile } from '../../src/client/components/FilePicker';
import { ModelPreviewSheet } from '../../src/client/components/ModelPreview';
import { useLanguage } from './harness';

const state = vi.hoisted(() => ({
  scenes: [] as unknown[],
  signals: [] as AbortSignal[],
  maxTriangles: 100_000,
  breaks: false,
}));

vi.mock('three', async (importOriginal) => ({
  ...(await importOriginal<typeof import('three')>()),
  WebGLRenderer: class {
    domElement = document.createElement('canvas');
    setPixelRatio() {}
    setSize() {}
    setAnimationLoop(draw: (() => void) | null) {
      draw?.();
    }
    render(scene: unknown) {
      state.scenes.push(scene);
    }
    dispose() {}
    forceContextLoss() {}
  },
}));
vi.mock('../../src/client/lib/project', async (importOriginal) => {
  const { readProject } = await import('../../src/client/lib/project/read');
  const { measureProject, plateModel } = await import('../../src/client/lib/project/geometry');
  return {
    ...(await importOriginal<typeof import('../../src/client/lib/project')>()),
    openProject: async (file: ArrayBuffer, { signal }: { signal: AbortSignal }) => {
      state.signals.push(signal);
      if (state.breaks) throw new TypeError('not foreseen');
      const { project, shapes } = await readProject(new Uint8Array(file));
      return {
        project,
        draw: (plate: number | null) => Promise.resolve(plateModel(shapes, plate, state.maxTriangles)),
        measure: () => Promise.resolve(measureProject(shapes, state.maxTriangles)),
      };
    },
  };
});

const example = (name: string) => new Blob([new Uint8Array(exampleProject(name))]);
const wait = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

/** A box with a corner at the origin as a binary STL. */
function boxStl(x: number, y: number, z: number): ArrayBuffer {
  const corner = (i: number) => [i & 1 ? x : 0, i & 2 ? y : 0, i & 4 ? z : 0];
  const sides = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  const triangles = sides.flatMap(([a, b, c, d]) => [
    [a!, b!, c!],
    [a!, c!, d!],
  ]);
  const view = new DataView(new ArrayBuffer(84 + triangles.length * 50));
  view.setUint32(80, triangles.length, true);
  triangles.forEach((triangle, t) =>
    triangle.flatMap(corner).forEach((value, i) => view.setFloat32(84 + t * 50 + 12 + i * 4, value, true)),
  );
  return view.buffer;
}

async function look(
  name: string,
  blob: Blob,
  stats: Parameters<typeof ModelPreviewSheet>[0]['stats'] = null,
) {
  const view = (open: boolean) => (
    <ModelPreviewSheet open={open} onClose={() => {}} name={name} source={source} stats={stats} />
  );
  const source = { blob };
  const { rerender } = render(view(true));
  // Until it no longer says that it is loading.
  await vi.waitFor(async () => {
    await wait();
    expect(screen.queryByText(/^Loading/)).toBeNull();
  }, 5000);
  await wait();
  return { close: () => rerender(view(false)) };
}
const meshes = () => {
  const found: Mesh[] = [];
  (state.scenes.at(-1) as Object3D).traverse((child) => {
    if (child instanceof Mesh) found.push(child);
  });
  return found;
};

// The viewer's own chunk is there at once in the tests.
beforeAll(async () => {
  await import('../../src/client/components/ModelViewer');
}, 60_000);

beforeEach(() => {
  useLanguage('en');
  Object.assign(state, { scenes: [], signals: [], maxTriangles: 100_000, breaks: false });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  return () => vi.unstubAllGlobals();
});

describe('the 3D preview of a 3MF project', () => {
  it('shows its cut-outs see-through, says what they are, and counts no material for them', async () => {
    await look('box.3mf', example('cut-out.3mf'), { volumeCm3: 99, sizeMm: [40, 40, 30] });
    expect(screen.getByText('Cut-out')).toBeTruthy();
    // Not what an older version of the app stored at the upload.
    expect(screen.getByText(/40 × 40 × 20 mm · 32 cm³/)).toBeTruthy();
    const [solid, veil] = meshes();
    expect((solid!.material as Material).transparent).toBe(false);
    expect((veil!.material as Material).transparent).toBe(true);
    // The model stands on the grid; the cut-out reaches through it.
    solid!.geometry.computeBoundingBox();
    const lowest = solid!.geometry.boundingBox!.min.z + solid!.parent!.position.y;
    expect(lowest).toBeCloseTo(0, 4);
  });

  it('shows all plates, and no legend without a cut-out', async () => {
    await look('two.3mf', example('two-colours.3mf'));
    expect(screen.queryByText('Cut-out')).toBeNull();
    expect(meshes()).toHaveLength(1);
    cleanup();
    await look('plates.3mf', example('plates.3mf'));
    expect(meshes()[0]!.geometry.getAttribute('position').count).toBe(4 * 12 * 3);
  });

  it.each([
    ['doctype.3mf', 'The model cannot be displayed. Downloading still works.'],
    ['prusa.3mf', 'The model cannot be displayed. Downloading still works.'],
    ['sliced.3mf', 'This file is sliced already and is not shown here. Downloading still works.'],
  ])('says in a line that %s is not shown', async (name, text) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await look(name, example(name));
    expect(screen.getByText(text).className).not.toContain('text-bad');
    expect(state.scenes).toHaveLength(0);
    // Nothing to turn or zoom.
    expect(screen.queryByText(/Rotate/)).toBeNull();
  });

  it('says that a project is too large to be shown', async () => {
    state.maxTriangles = 5;
    await look('box.3mf', example('cut-out.3mf'), { volumeCm3: 32, sizeMm: [40, 40, 20] });
    expect(
      screen.getByText('The model is too large to be shown here. Downloading still works.'),
    ).toBeTruthy();
    expect(screen.getByText(/40 × 40 × 20 mm/)).toBeTruthy();
  });

  it('says so when something else goes wrong, instead of loading for ever', async () => {
    state.breaks = true;
    await look('box.3mf', example('cut-out.3mf'));
    expect(screen.getByText('The model could not be loaded.')).toBeTruthy();
    expect(state.signals[0]!.aborted).toBe(true);
  });

  it('keeps no worker once the model is there, and none after closing', async () => {
    const { close } = await look('box.3mf', example('cut-out.3mf'));
    expect(state.signals.map((signal) => signal.aborted)).toEqual([true]);
    close();
  });

  it('gives an STL to the viewer as before', async () => {
    await look('box.stl', new Blob([boxStl(10, 20, 30)]));
    expect(state.signals).toHaveLength(0);
    expect(screen.getByText(/10 × 20 × 30 mm · 6 cm³/)).toBeTruthy();
    expect(meshes()).toHaveLength(1);
  });
});

describe('the figures of a chosen file', () => {
  it('count no cut-outs, and a file the reader refuses can still be chosen', async () => {
    const onAdd = vi.fn<(files: PendingFile[]) => void>();
    render(<FilePicker printer="3d" pending={[]} onAdd={onAdd} onRemove={() => {}} />);
    const input = document.querySelector<HTMLInputElement>('input[accept*=".3mf"]')!;
    const choose = async (name: string) => {
      const file = new File([new Uint8Array(exampleProject(name))], name);
      onAdd.mockClear();
      fireEvent.change(input, { target: { files: [file] } });
      await vi.waitFor(async () => {
        await wait();
        expect(onAdd).toHaveBeenCalled();
      }, 5000);
      return onAdd.mock.lastCall![0][0]!;
    };
    expect((await choose('cut-out.3mf')).stats!.volumeCm3).toBeCloseTo(32, 3);
    expect((await choose('doctype.3mf')).stats).toBeNull();
    expect(state.signals.every((signal) => signal.aborted)).toBe(true);
  });
});
