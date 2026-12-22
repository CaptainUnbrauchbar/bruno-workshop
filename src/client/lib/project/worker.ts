// Reads a project off the main thread (index.ts starts it): a large or hostile file never holds up the page, and the
// page can end it at any moment.

import { ProjectError, type ProjectProblem } from './error';
import { readProject } from './read';
import type { Project } from './types';

export type ProjectWorkerMessage =
  | { type: 'progress'; percent: number }
  | { type: 'done'; project: Project }
  | { type: 'failed'; problem: ProjectProblem; reason: string; prusaSlicer: boolean };

/** The part of a worker's global scope this file uses: the app's types know only the page's. */
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ArrayBuffer>) => void) | null;
  postMessage: (message: ProjectWorkerMessage, transfer?: Transferable[]) => void;
};

scope.onmessage = ({ data }) => {
  let last = -1;
  readProject(new Uint8Array(data), undefined, (read, of) => {
    const percent = Math.floor((read / of) * 100);
    if (percent === last) return;
    last = percent;
    scope.postMessage({ type: 'progress', percent });
  }).then(
    (project) => {
      const moved: Transferable[] = [];
      for (const { vertices, triangles, paint } of project.meshes) {
        moved.push(vertices.buffer, triangles.buffer);
        if (paint) moved.push(paint.buffer);
      }
      scope.postMessage({ type: 'done', project }, moved);
    },
    (error: unknown) =>
      scope.postMessage({
        type: 'failed',
        problem: error instanceof ProjectError ? error.problem : 'unreadable_here',
        reason: error instanceof Error ? error.message : 'unknown',
        prusaSlicer: error instanceof ProjectError && error.prusaSlicer,
      }),
  );
};
