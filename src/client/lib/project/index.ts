// An unsliced 3MF project in the browser: `loadProject` reads it in a worker of its own, which ends with the reading.

import { ProjectError } from './error';
import type { Project } from './types';
import type { ProjectWorkerMessage } from './worker';

export { ProjectError, type ProjectProblem } from './error';
export { plainModel, plateModel, platePlan, type Footprint, type StageModel } from './geometry';
export { MAX_DRAWN_TRIANGLES } from './read';
export type { AuthorSettings, Project, ProjectFilament, ProjectPlate } from './types';

/** So long without a sign of progress, and the reading is given up. */
const STALL_MS = 60_000;

/**
 * Reads the project; `file` is handed over to the worker and empty afterwards. Rejects with a `ProjectError`, or with
 * the signal's reason.
 */
export function loadProject(
  file: ArrayBuffer,
  { signal, onProgress }: { signal: AbortSignal; onProgress?: (percent: number) => void },
): Promise<Project> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    let stall: ReturnType<typeof setTimeout>;
    const end = () => {
      clearTimeout(stall);
      signal.removeEventListener('abort', aborted);
      worker.terminate();
    };
    const fail = (error: unknown) => {
      end();
      reject(error instanceof Error ? error : new ProjectError('unreadable_here', 'the reading ended'));
    };
    const aborted = () => fail(signal.reason);
    const alive = () => {
      clearTimeout(stall);
      stall = setTimeout(
        () => fail(new ProjectError('unreadable_here', 'the reading takes too long')),
        STALL_MS,
      );
    };
    worker.onmessage = ({ data }: MessageEvent<ProjectWorkerMessage>) => {
      if (data.type === 'progress') {
        alive();
        onProgress?.(data.percent);
      } else if (data.type === 'done') {
        end();
        resolve(data.project);
      } else fail(new ProjectError(data.problem, data.reason, data.prusaSlicer));
    };
    // The worker did not load, or ran out of memory.
    worker.onerror = () => fail(new ProjectError('unreadable_here', 'the worker ended'));
    if (signal.aborted) {
      aborted();
      return;
    }
    signal.addEventListener('abort', aborted);
    alive();
    worker.postMessage(file, [file]);
  });
}
