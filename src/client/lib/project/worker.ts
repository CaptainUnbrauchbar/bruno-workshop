// Reads a project off the main thread and keeps its shapes there (index.ts starts it): the page gets only what does not
// grow with the triangles, and the triangles of a plate when it asks for them. A large or hostile file never holds up
// the page, and the page can end it at any moment.

import { ProjectError, type ProjectProblem } from './error';
import type { MeshStats } from '../model';
import { measureProject, plateModel, type StageModel } from './geometry';
import { MAX_DRAWN_TRIANGLES, readProject } from './read';
import type { Project, ProjectShapes } from './types';

export type ProjectWorkerRequest =
  | { type: 'read'; file: ArrayBuffer }
  | { type: 'draw'; plate: number }
  /** `null`: all plates. */
  | { type: 'measure'; plate: number | null };
export type ProjectWorkerMessage =
  | { type: 'progress'; percent: number }
  | { type: 'done'; project: Project }
  | { type: 'failed'; problem: ProjectProblem; reason: string; prusaSlicer: boolean }
  /** The answers come in the order of the requests. */
  | { type: 'drawn'; stage: StageModel | null }
  | { type: 'measured'; stats: MeshStats | null };

/** The part of a worker's global scope this file uses: the app's types know only the page's. */
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ProjectWorkerRequest>) => void) | null;
  postMessage: (message: ProjectWorkerMessage, transfer?: Transferable[]) => void;
};

let shapes: ProjectShapes | null = null;

async function read(file: ArrayBuffer): Promise<void> {
  let last = -1;
  try {
    const found = await readProject(new Uint8Array(file), undefined, (done, of) => {
      const percent = Math.floor((done / of) * 100);
      if (percent === last) return;
      last = percent;
      scope.postMessage({ type: 'progress', percent });
    });
    shapes = found.shapes;
    scope.postMessage({ type: 'done', project: found.project });
  } catch (error) {
    scope.postMessage({
      type: 'failed',
      problem: error instanceof ProjectError ? error.problem : 'unreadable_here',
      reason: error instanceof Error ? error.message : 'unknown',
      prusaSlicer: error instanceof ProjectError && error.prusaSlicer,
    });
  }
}

scope.onmessage = ({ data }) => {
  if (data.type === 'read') {
    void read(data.file);
    return;
  }
  if (data.type === 'measure') {
    scope.postMessage({
      type: 'measured',
      stats: shapes && measureProject(shapes, data.plate, MAX_DRAWN_TRIANGLES),
    });
    return;
  }
  const stage = shapes && plateModel(shapes, data.plate, MAX_DRAWN_TRIANGLES);
  const moved = stage
    ? [stage.positions, ...stage.seeThrough.map((part) => part.positions)].map((list) => list.buffer)
    : [];
  scope.postMessage({ type: 'drawn', stage }, moved);
};
