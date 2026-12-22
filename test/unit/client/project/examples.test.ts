import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ProjectError } from '../../../../src/client/lib/project/error';
import { readProject } from '../../../../src/client/lib/project/read';
import { EXAMPLE_PROJECTS, EXAMPLE_PROJECTS_SHA256 } from '../../../../src/shared/example-projects';

describe('the example projects', () => {
  it('are the same in the app and in the bridge', () => {
    const sum = createHash('sha256');
    for (const { bytes } of EXAMPLE_PROJECTS) sum.update(bytes());
    // Changed an example? Copy src/shared/example-projects.ts into the other repository, with this sum in it.
    expect(sum.digest('hex')).toBe(EXAMPLE_PROJECTS_SHA256);
    expect(EXAMPLE_PROJECTS).toHaveLength(24);
  });

  it.each(EXAMPLE_PROJECTS.map((entry) => [entry.name, entry] as const))(
    'reads %s as expected',
    async (_name, { bytes, expect: expected }) => {
      const read = readProject(bytes());
      if ('error' in expected) {
        const error = await read.then(
          () => null,
          (reason: unknown) => reason,
        );
        expect(error).toBeInstanceOf(ProjectError);
        expect((error as ProjectError).problem).toBe(expected.error);
        return;
      }
      const { project, shapes } = await read;
      const found = project.plates.map((plate) => ({
        number: plate.number,
        objects: plate.objects,
        colours: plate.colours,
        negativeParts: shapes.plates
          .get(plate.number)!
          .flatMap(({ object }) => object.parts)
          .filter((entry) => entry.kind === 'negative_part').length,
      }));
      expect(found).toEqual(expected.plates);
    },
  );
});
