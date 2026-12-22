// Why a 3MF project cannot be sliced or shown: the bridge's codes (docs/SLICING_3MF.md in the umbrella repo, section
// 7) for what its content says, and `unreadable_here` for what only this browser could not do.

export const PROJECT_PROBLEMS = [
  'project_invalid',
  'project_unsupported',
  'project_sliced',
  'project_too_large',
  'unreadable_here',
] as const;
export type ProjectProblem = (typeof PROJECT_PROBLEMS)[number];

export class ProjectError extends Error {
  readonly problem: ProjectProblem;
  /** Refused for what only PrusaSlicer writes: its person has a way out that others do not need. */
  readonly prusaSlicer: boolean;

  /** `reason`: English, for the console; it never quotes the file. */
  constructor(problem: ProjectProblem, reason: string, prusaSlicer = false) {
    super(reason);
    this.name = 'ProjectError';
    this.problem = problem;
    this.prusaSlicer = prusaSlicer;
  }
}

export const invalid = (reason: string) => new ProjectError('project_invalid', reason);
export const unsupported = (reason: string) => new ProjectError('project_unsupported', reason);
/** What PrusaSlicer keeps in a way of its own, which is not read. */
export const prusaSlicer = (reason: string) => new ProjectError('project_unsupported', reason, true);
export const tooLarge = (reason: string) => new ProjectError('project_too_large', reason);
