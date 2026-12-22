// The model of a slicing page: fetched once, an STL read here, a 3MF project in a worker (lib/project), and the
// triangles of the chosen plate for the stage.

import { useEffect, useMemo, useState } from 'react';
import { parseStl } from '../../lib/model';
import {
  loadProject,
  MAX_DRAWN_TRIANGLES,
  plainModel,
  plateModel,
  ProjectError,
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
  /** `null` until it is read, and for a plate too large to be drawn. */
  stage: StageModel | null;
  /** How much of a project is read. */
  percent: number | null;
  /** `load`: it could not be fetched, or is no STL; else why the project is refused, a key of the texts. */
  problem: 'load' | ProjectProblem | 'project_prusaslicer' | null;
}

type Loaded = { stl: StageModel } | { project: Project };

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
      if (format === '3mf') return { project: await loadProject(buffer, { signal, onProgress: setPercent }) };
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
  const stage = useMemo(() => {
    if (loaded && 'stl' in loaded) return loaded.stl;
    return project && plate ? plateModel(project, plate, MAX_DRAWN_TRIANGLES) : null;
  }, [loaded, project, plate]);
  return { ready: loaded !== null, project, plate, stage, percent, problem };
}
