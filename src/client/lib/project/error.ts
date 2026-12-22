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

  /** `reason`: English, for the console; it never quotes the file. */
  constructor(problem: ProjectProblem, reason: string) {
    super(reason);
    this.name = 'ProjectError';
    this.problem = problem;
  }
}

export const invalid = (reason: string) => new ProjectError('project_invalid', reason);
export const unsupported = (reason: string) => new ProjectError('project_unsupported', reason);
export const tooLarge = (reason: string) => new ProjectError('project_too_large', reason);
