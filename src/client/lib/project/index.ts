// An unsliced 3MF project in the browser: `openProject` reads it in a worker of its own, which keeps the shapes and
// makes the triangles of the plate that is looked at.

import type { MeshStats } from '../model';
import { ProjectError } from './error';
import type { StageModel } from './geometry';
import type { Project } from './types';
import type { ProjectWorkerMessage, ProjectWorkerRequest } from './worker';

export { ProjectError, type ProjectProblem } from './error';
export { plainModel, type StageModel } from './geometry';
export type { AuthorSettings, Footprint, Project, ProjectFilament, ProjectPlate } from './types';

/** So long without a sign of progress, and the reading or drawing is given up. */
const STALL_MS = 60_000;

export interface OpenProject {
  project: Project;
  /** The triangles of a plate; `null`: more than are drawn. Rejects when this browser cannot make them. */
  draw: (plate: number) => Promise<StageModel | null>;
  /** Volume and size of what a plate prints, or all of them (`null`); `null`: more triangles than are drawn. */
  measure: (plate: number | null) => Promise<MeshStats | null>;
}

/**
 * Reads the project; `file` is handed over to the worker and empty afterwards. Rejects with a `ProjectError`, or with
 * the signal's reason. The worker lives until the signal aborts.
 */
export function openProject(
  file: ArrayBuffer,
  { signal, onProgress }: { signal: AbortSignal; onProgress?: (percent: number) => void },
): Promise<OpenProject> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const send = (request: ProjectWorkerRequest, moved: Transferable[] = []) =>
      worker.postMessage(request, moved);
    /** Those that wait for an answer of the worker, in the order they asked. */
    const waiting: { answer: (message: ProjectWorkerMessage) => void; reject: (error: Error) => void }[] = [];
    /** Why the worker is no more. */
    let ended: Error | null = null;
    let stall: ReturnType<typeof setTimeout> | undefined;
    const fail = (reason: unknown) => {
      if (ended) return;
      ended = reason instanceof Error ? reason : new ProjectError('unreadable_here', 'the reading ended');
      clearTimeout(stall);
      signal.removeEventListener('abort', aborted);
      worker.terminate();
      reject(ended);
      for (const { reject: refuse } of waiting.splice(0)) refuse(ended);
    };
    const aborted = () => fail(signal.reason);
    /** From now on it has to be heard of, or, with nothing to do, not. */
    const expect = (more: boolean) => {
      clearTimeout(stall);
      if (more)
        stall = setTimeout(() => fail(new ProjectError('unreadable_here', 'it takes too long')), STALL_MS);
    };
    const ask = <T>(request: ProjectWorkerRequest, read: (message: ProjectWorkerMessage) => T | null) =>
      new Promise<T | null>((answered, refuse) => {
        if (ended) return refuse(ended);
        waiting.push({ answer: (message) => answered(read(message)), reject: refuse });
        expect(true);
        send(request);
      });
    const draw = (plate: number) =>
      ask({ type: 'draw', plate }, (message) => (message.type === 'drawn' ? message.stage : null));
    const measure = (plate: number | null) =>
      ask({ type: 'measure', plate }, (message) => (message.type === 'measured' ? message.stats : null));
    worker.onmessage = ({ data }: MessageEvent<ProjectWorkerMessage>) => {
      if (data.type === 'failed') return fail(new ProjectError(data.problem, data.reason, data.prusaSlicer));
      if (data.type === 'progress') {
        expect(true);
        onProgress?.(data.percent);
        return;
      }
      if (data.type === 'done') resolve({ project: data.project, draw, measure });
      else waiting.shift()?.answer(data);
      expect(waiting.length > 0);
    };
    // The worker did not load, or ran out of memory.
    worker.onerror = () => fail(new ProjectError('unreadable_here', 'the worker ended'));
    if (signal.aborted) return aborted();
    signal.addEventListener('abort', aborted);
    expect(true);
    send({ type: 'read', file }, [file]);
  });
}
