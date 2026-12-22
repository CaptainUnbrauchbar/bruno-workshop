// The model of a slicing page: fetched once, an STL read here, a 3MF project in a worker (lib/project), which also makes
// the triangles of the chosen plate for the stage.

import { useEffect, useState } from 'react';
import { parseStl } from '../../lib/model';
import {
  openProject,
  plainModel,
  ProjectError,
  type OpenProject,
  type Project,
  type ProjectPlate,
  type ProjectProblem,
  type StageModel,
} from '../../lib/project';

export interface SliceModel {
  /** The model is read: it can be sliced, also when it is too large to be drawn. */
  ready: boolean;
  /** `null` for an STL and until it is read. */
  project: Project | null;
  /** The chosen plate, or the first one. */
  plate: ProjectPlate | null;
  /** `null` until it is read, while a plate is being drawn, and for one too large to be drawn. */
  stage: StageModel | null;
  /** The triangles of the plate are on their way. */
  drawing: boolean;
  /** How much of a project is read. */
  percent: number | null;
  /** `load`: it could not be fetched, or is no STL; else why the project is refused, a key of the texts. */
  problem: 'load' | ProjectProblem | 'project_prusaslicer' | null;
}

type Loaded = { stl: StageModel } | OpenProject;

export function useSliceModel(
  url: string | null,
  format: 'stl' | '3mf' | null,
  plateNumber: number | null,
): SliceModel {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const [problem, setProblem] = useState<SliceModel['problem']>(null);
  useEffect(() => {
    if (!url || !format) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoaded(null);
    setPercent(null);
    setProblem(null);
    const read = async (): Promise<Loaded> => {
      const res = await fetch(url, { credentials: 'same-origin', signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buffer = await res.arrayBuffer();
      if (format === '3mf') return openProject(buffer, { signal, onProgress: setPercent });
      const triangles = parseStl(buffer);
      if (triangles.length === 0) throw new Error('no triangles');
      return { stl: plainModel(triangles) };
    };
    read().then(
      (next) => !signal.aborted && setLoaded(next),
      (error: unknown) => {
        if (signal.aborted) return;
        if (error instanceof ProjectError) console.warn('Project not readable:', error.message);
        setProblem(
          !(error instanceof ProjectError)
            ? 'load'
            : error.prusaSlicer
              ? 'project_prusaslicer'
              : error.problem,
        );
      },
    );
    return () => controller.abort();
  }, [url, format]);

  const project = loaded && 'project' in loaded ? loaded.project : null;
  const plate = project
    ? (project.plates.find((entry) => entry.number === plateNumber) ?? project.plates[0] ?? null)
    : null;
  const [drawn, setDrawn] = useState<{ of: ProjectPlate; stage: StageModel | null } | null>(null);
  useEffect(() => {
    if (!loaded || !('project' in loaded) || !plate) return;
    let left = false;
    const done = (stage: StageModel | null) => !left && setDrawn({ of: plate, stage });
    // What cannot be drawn here can still be sliced.
    loaded.draw(plate.number).then(done, () => done(null));
    return () => {
      left = true;
    };
  }, [loaded, plate]);
  const own = drawn?.of === plate ? drawn : null;
  return {
    ready: loaded !== null,
    project,
    plate,
    stage: loaded && 'stl' in loaded ? loaded.stl : (own?.stage ?? null),
    drawing: plate !== null && own === null,
    percent,
    problem,
  };
}
