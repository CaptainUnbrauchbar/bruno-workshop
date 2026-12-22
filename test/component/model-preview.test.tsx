// The 3D preview of a file: a 3MF project is read by the reader of the slicing pages, in its worker, and shown plate by
// plate in its own colours, its cut-outs see-through with their legend and not counted as material; one the reader
// refuses or that is too large says so in a line. An STL goes to the viewer as before. The worker is replaced by the reader itself, WebGL by a renderer
// that keeps the scene it is given.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Mesh, type MeshStandardMaterial, type Object3D } from 'three';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { exampleProject } from '../../src/shared/example-projects';
import { FilePicker, type PendingFile } from '../../src/client/components/FilePicker';
import { ModelPreviewSheet } from '../../src/client/components/ModelPreview';
import { formatSize, formatVolume } from '../../src/client/lib/format';
import { measureProject, plateModel } from '../../src/client/lib/project/geometry';
import { readProject } from '../../src/client/lib/project/read';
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
        draw: (plate: number) => Promise.resolve(plateModel(shapes, plate, state.maxTriangles)),
        measure: (plate: number | null) => Promise.resolve(measureProject(shapes, plate, state.maxTriangles)),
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
  color: string | null = null,
) {
  const view = (open: boolean) => (
    <ModelPreviewSheet
      open={open}
      onClose={() => {}}
      name={name}
      source={source}
      stats={stats}
      color={color}
    />
  );
  const source = { blob };
  const { rerender } = render(view(true));
  await loaded();
  return { close: () => rerender(view(false)) };
}
/** Until it no longer says that it is loading. */
async function loaded() {
  await vi.waitFor(async () => {
    await wait();
    expect(screen.queryByText(/^Loading/)).toBeNull();
  }, 5000);
  await wait();
}
const meshes = () => {
  const found: Mesh[] = [];
  (state.scenes.at(-1) as Object3D).traverse((child) => {
    if (child instanceof Mesh) found.push(child);
  });
  return found;
};

/** The colours something is drawn in, those of what is see-through apart. */
const drawnIn = () => {
  const materials = meshes().flatMap(({ material }) => material as MeshStandardMaterial[]);
  const colours = (transparent: boolean) =>
    materials
      .filter((material) => material.transparent === transparent)
      .map(({ color }) => `#${color.getHexString()}`);
  return { solid: colours(false), veils: colours(true) };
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
    expect(screen.getByText('40 × 40 × 20 mm · at most 32 cm³')).toBeTruthy();
    const [solid, veil] = meshes();
    expect(veil).toBeTruthy();
    expect(drawnIn()).toMatchObject({ solid: [expect.any(String)], veils: ['#a15c00'] });
    // The model stands on the grid; the cut-out reaches through it.
    solid!.geometry.computeBoundingBox();
    const lowest = solid!.geometry.boundingBox!.min.z + solid!.parent!.position.y;
    expect(lowest).toBeCloseTo(0, 4);
  });

  it('shows one plate, the first, with its size, and the others on request', async () => {
    await look('plates.3mf', example('plates.3mf'));
    const plates = () => screen.getAllByRole('radio');
    expect(plates().map((plate) => plate.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    expect(plates()[0]!.textContent).not.toContain('sliced');
    const triangles = () => meshes()[0]!.geometry.getAttribute('position').count / 3;
    const { shapes } = await readProject(exampleProject('plates.3mf'));
    const figures = (plate: number) => {
      const { sizeMm, volumeCm3 } = measureProject(shapes, plate, 1000)!;
      const volume = formatVolume(volumeCm3);
      return screen.getByText(
        `${formatSize(sizeMm)} · ${plate === 1 ? `at most ${volume}` : `${volume} (solid)`}`,
      );
    };
    expect(triangles()).toBe(plateModel(shapes, 1, 1000)!.positions.length / 9);
    expect(figures(1)).toBeTruthy();

    fireEvent.click(plates()[1]!);
    await loaded();
    expect(plates().map((plate) => plate.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    expect(triangles()).toBe(plateModel(shapes, 2, 1000)!.positions.length / 9);
    expect(figures(2)).toBeTruthy();
    // The project is read once.
    expect(state.signals).toHaveLength(1);
  });

  it('has no plate picker for one plate, and no legend without a cut-out', async () => {
    await look('two.3mf', example('two-colours.3mf'));
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByText('Cut-out')).toBeNull();
    expect(screen.getByText(/cm³ \(solid\)/)).toBeTruthy();
  });

  it('draws the project in its own colours, the painted ones as well', async () => {
    for (const name of ['two-colours.3mf', 'painted.3mf', 'modifier.3mf']) {
      const { project, shapes } = await readProject(exampleProject(name));
      const { colours, seeThrough } = plateModel(shapes, 1, 1000)!;
      const own = (colour: number) => (project.filaments[colour - 1]?.color ?? '#F59E0B').toLowerCase();
      await look(name, example(name));
      expect(drawnIn()).toEqual({
        solid: colours.map(({ colour }) => own(colour)),
        veils: seeThrough.map(({ colour }) => (colour === null ? '#a15c00' : own(colour))),
      });
      cleanup();
    }
  });

  it('draws it in the chosen filament once there is one, and in amber without any colour', async () => {
    await look('painted.3mf', example('painted.3mf'), null, '#1D4ED8');
    expect(new Set(drawnIn().solid)).toEqual(new Set(['#1d4ed8']));
    expect(drawnIn().veils).toEqual(['#a15c00']);
    cleanup();
    await look('plain.3mf', example('plain.3mf'));
    expect(drawnIn()).toEqual({ solid: ['#f59e0b'], veils: [] });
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

  it('says that a plate is too large to be shown, without figures nobody measured, and shows the others', async () => {
    const { shapes } = await readProject(exampleProject('plates.3mf'));
    const sizes = [1, 2].map((plate) => {
      const { positions, seeThrough } = plateModel(shapes, plate, 1000)!;
      return [positions, ...seeThrough.map((part) => part.positions)].reduce((n, l) => n + l.length / 9, 0);
    });
    const [large, small] = sizes[0]! > sizes[1]! ? [0, 1] : [1, 0];
    expect(sizes[large]).toBeGreaterThan(sizes[small]!);
    state.maxTriangles = sizes[small]!;
    await look('plates.3mf', example('plates.3mf'), { volumeCm3: 99, sizeMm: [421, 363, 26] });
    const tooLarge = () =>
      screen.queryByText('The model is too large to be shown here. Downloading still works.');
    fireEvent.click(screen.getAllByRole('radio')[large]!);
    await loaded();
    expect(tooLarge()).toBeTruthy();
    expect(screen.queryByText(/cm³/)).toBeNull();
    fireEvent.click(screen.getAllByRole('radio')[small]!);
    await loaded();
    expect(tooLarge()).toBeNull();
    expect(screen.getByText(/cm³/)).toBeTruthy();
  });

  it('says so when something else goes wrong, instead of loading for ever', async () => {
    state.breaks = true;
    await look('box.3mf', example('cut-out.3mf'));
    expect(screen.getByText('The model could not be loaded.')).toBeTruthy();
  });

  it('keeps the worker while the sheet is open, and none after closing', async () => {
    const { close } = await look('box.3mf', example('cut-out.3mf'));
    expect(state.signals.map((signal) => signal.aborted)).toEqual([false]);
    close();
    expect(state.signals.map((signal) => signal.aborted)).toEqual([true]);
  });

  it('gives an STL to the viewer as before', async () => {
    await look('box.stl', new Blob([boxStl(10, 20, 30)]));
    expect(state.signals).toHaveLength(0);
    expect(screen.getByText('10 × 20 × 30 mm · 6 cm³ (solid)')).toBeTruthy();
    expect(drawnIn()).toEqual({ solid: ['#f59e0b'], veils: [] });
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
    // The volume of all plates; a size across several beside each other says nothing.
    const { stats } = await choose('plates.3mf');
    const { shapes } = await readProject(exampleProject('plates.3mf'));
    const volumes = [1, 2].map((plate) => measureProject(shapes, plate, 1000)!.volumeCm3);
    expect(stats!.volumeCm3).toBeCloseTo(volumes[0]! + volumes[1]!, 3);
    expect(stats!.sizeMm).toBeNull();
    expect((await choose('doctype.3mf')).stats).toBeNull();
    expect(state.signals.every((signal) => signal.aborted)).toBe(true);
  });
});
