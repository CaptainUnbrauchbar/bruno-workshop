import { describe, expect, it } from 'vitest';
import { openArchive } from '../../../../src/client/lib/project/archive';
import { ProjectError } from '../../../../src/client/lib/project/error';
import { measureProject, plateModel } from '../../../../src/client/lib/project/geometry';
import { paintingOf } from '../../../../src/client/lib/project/paint';
import { MAX_DRAWN_TRIANGLES, readProject } from '../../../../src/client/lib/project/read';
import { quatOfRotation, rotateVector, type Vec3 } from '../../../../src/client/lib/slicing';
import { exampleProject } from '../../../../src/shared/example-projects';
import { cube, model, project, zip } from './zip';

const SETTINGS = 'Metadata/model_settings.config';
const HINTS = 'Metadata/project_settings.config';
const LIMITS = { entries: 10, unpackedBytes: 100_000, configBytes: 2000 };

const problemOf = async (read: Promise<unknown>) => {
  const error: unknown = await read.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ProjectError);
  return (error as ProjectError).problem;
};
const plain = model(cube(1), '<item objectid="1"/>');

describe('a stranger’s archive', () => {
  it('reads packed entries, also with ZIP64 sizes', async () => {
    const bytes = zip([{ name: 'a.txt', data: 'x'.repeat(5000), zip64: true }]);
    expect(new TextDecoder().decode(await openArchive(bytes).bytes('a.txt'))).toBe('x'.repeat(5000));
  });

  it.each([
    ['no archive', new Uint8Array(100), 'project_invalid'],
    ['nothing at all', new Uint8Array(0), 'project_invalid'],
    ['cut off', project(plain).slice(0, 200), 'project_invalid'],
    ['encrypted', zip([{ name: 'a', data: 'x', encrypted: true }]), 'project_invalid'],
    ['a path out of it', zip([{ name: '../a', data: 'x' }]), 'project_invalid'],
    ['a path with a drive', zip([{ name: 'C:/a', data: 'x' }]), 'project_invalid'],
    [
      'a name twice',
      zip([
        { name: 'a', data: 'x' },
        { name: 'a', data: 'y' },
      ]),
      'project_invalid',
    ],
    ['more entries than the directory holds', zip([{ name: 'a', data: 'x' }], 3), 'project_invalid'],
    ['too many entries', zip([], 11), 'project_too_large'],
    ['too much unpacked', zip([{ name: 'a', data: 'x', says: 100_001 }]), 'project_too_large'],
    [
      'a name without an end',
      project(plain, { [`Metadata/${'slic'.repeat(15_000)}`]: '' }),
      'project_invalid',
    ],
  ] as const)('%s', async (_name, bytes, problem) => {
    expect(await problemOf(readProject(bytes, LIMITS))).toBe(problem);
  });

  it('unpacks no more than its directory says', async () => {
    const bomb = zip([{ name: 'a', data: 'x'.repeat(50_000), says: 10 }]);
    expect(await problemOf(openArchive(bomb).bytes('a'))).toBe('project_invalid');
    const short = zip([{ name: 'a', data: 'x', says: 10 }]);
    expect(await problemOf(openArchive(short).bytes('a'))).toBe('project_invalid');
  });

  it('refuses settings that are too large', async () => {
    const bytes = project(plain, { [HINTS]: JSON.stringify({ more: 'x'.repeat(3000) }) });
    expect(await problemOf(readProject(bytes, LIMITS))).toBe('project_too_large');
  });
});

describe('a stranger’s model', () => {
  it.each([
    ['a DOCTYPE', '<!DOCTYPE x>' + plain],
    ['CDATA', '<model><![CDATA[x]]></model>'],
    ['two roots', '<model/><model/>'],
    ['no end', plain.slice(0, -10)],
    ['a wrong end', '<model><build></model></build>'],
    ['no element', 'just text'],
    ['levels without an end', '<a>'.repeat(40) + '</a>'.repeat(40)],
    ['an attribute twice', '<model unit="inch" unit="meter"/>'],
    ['an attribute without quotes', '<model unit=inch/>'],
    ['an unknown unit', '<model unit="parsec"/>'],
    ['a vertex that is no number', plain.replace('x="10"', 'x="ten"')],
    ['a corner that is not there', plain.replace('v1="0"', 'v1="8"')],
    ['a turn of eleven numbers', plain.replace('<item ', '<item transform="1 0 0 0 1 0 0 0 1 0 0" ')],
    ['nothing on the plate', model(cube(1), '')],
  ])('%s is invalid', async (_name, root) => {
    expect(await problemOf(readProject(project(root)))).toBe('project_invalid');
  });

  it('ends for components that multiply without an end', async () => {
    const levels = Array.from({ length: 7 }, (_, level) => {
      const inner = `<component objectid="${level + 1}"/>`.repeat(20);
      return `<object id="${level + 2}" type="model"><components>${inner}</components></object>`;
    });
    const bytes = project(model(cube(1) + levels.join(''), '<item objectid="8"/>'));
    expect(await problemOf(readProject(bytes))).toBe('project_unsupported');
  });

  it('reads a tag that is cut between two pieces, and comments', async () => {
    const root = plain.replace('<build>', `<!-- ${'>'.repeat(200_000)} --><build>`);
    expect((await readProject(project(root))).project.plates).toHaveLength(1);
  });

  it('takes no longer than its size allows, whatever stands in a tag or a comment', async () => {
    const started = Date.now();
    for (const filling of ['a'.repeat(3_000_000), 'a '.repeat(1_500_000), ' '.repeat(3_000_000)])
      expect(await problemOf(readProject(project(plain.replace('<vertex ', `<vertex ${filling}`))))).toBe(
        'project_invalid',
      );
    const attributes = Array.from({ length: 65 }, (_, index) => ` a${index}=""`).join('');
    expect(await problemOf(readProject(project(plain.replace('<vertex ', `<vertex${attributes} `))))).toBe(
      'project_invalid',
    );
    const comment = plain.replace('<build>', `<!--${'- '.repeat(4_000_000)}--><build>`);
    expect((await readProject(project(comment))).project.plates).toHaveLength(1);
    expect(await problemOf(readProject(project(`${plain}<!--${'-'.repeat(300_000)}`)))).toBe(
      'project_invalid',
    );
    expect(Date.now() - started).toBeLessThan(15_000);
  }, 30_000);

  it('counts the parts by how often they are placed, also those no plate uses', async () => {
    const ids = Array.from({ length: 2400 }, (_, index) => index + 1);
    const all = `<object id="9000"><components>${ids.map((id) => `<component objectid="${id}"/>`).join('')}</components></object>`;
    const many = model(ids.map((id) => cube(id)).join('') + all, '<item objectid="9000"/>'.repeat(5000));
    expect(await problemOf(readProject(project(many)))).toBe('project_unsupported');
    const unused = (count: number) =>
      Array.from(
        { length: count },
        (_, index) =>
          `<object id="${index + 2}"><components>${'<component objectid="1"/>'.repeat(3000)}</components></object>`,
      ).join('');
    const withUnused = (count: number) =>
      readProject(project(model(cube(1) + unused(count), '<item objectid="1"/>')));
    expect((await withUnused(6)).project.plates).toHaveLength(1);
    expect(await problemOf(withUnused(7))).toBe('project_unsupported');
  });

  it('reads no other file than what lies on a plate needs', async () => {
    const elsewhere =
      '<object id="2"><components><component p:path="/3D/Objects/x.model" objectid="1"/></components></object>';
    const evil = { '3D/Objects/x.model': '<!DOCTYPE x>' };
    const read = (item: number) =>
      readProject(project(model(cube(1) + elsewhere, `<item objectid="${item}"/>`), evil));
    expect((await read(1)).project.plates).toHaveLength(1);
    expect(await problemOf(read(2))).toBe('project_invalid');
  });

  it('is shown at once, however often a large mesh is placed', async () => {
    // 200,000 corners placed 4,000 times: what is measured of a mesh is measured once.
    const corners = '<vertex x="1" y="1" z="1"/>'.repeat(200_000);
    const large = cube(1).replace('</vertices>', `${corners}</vertices>`);
    const started = Date.now();
    const { project: page, shapes } = await readProject(
      project(model(large, '<item objectid="1"/>'.repeat(4000)), { [SETTINGS]: '<config/>' }),
    );
    expect(page.plates[0]).toMatchObject({ objects: 4000 });
    expect(page.plates[0]!.plan).toHaveLength(4000);
    expect(plateModel(shapes, 1, MAX_DRAWN_TRIANGLES)!.positions).toHaveLength(4000 * 12 * 9);
    expect(Date.now() - started).toBeLessThan(15_000);
  }, 30_000);
});

describe('objects one on the other', () => {
  const at = (id: number, x: number, z: number, turn = '1 0 0 0 1 0 0 0 1') =>
    `<item objectid="${id}" transform="${turn} ${x} 0 ${z}"/>`;
  const placedOf = async (items: string, more = {}) => {
    const { project: page, shapes } = await readProject(project(model(cube(1) + cube(2), items), more));
    const placed = shapes.plates.get(1)!;
    expect(page.plates[0]!.objects).toBe(placed.length);
    return placed;
  };

  it('become the parts of one object in a plain 3MF, where they are', async () => {
    const placed = await placedOf(at(1, 100, -5) + at(2, 100, 5) + at(2, 130, -5));
    expect(placed).toHaveLength(1);
    expect(placed[0]!.object.parts.map((part) => part.matrix.slice(9))).toEqual([
      [100, 0, -5],
      [100, 0, 5],
      [130, 0, -5],
    ]);
    expect(placed[0]!.box).toEqual({ min: [100, 0, -5], max: [140, 10, 15] });
  });

  it('stay objects of their own when all stand at one height, and become one when it cannot be told', async () => {
    expect(await placedOf(at(1, 100, 3) + at(2, 130, 3.01))).toHaveLength(2);
    expect(await placedOf(at(1, 100, 0) + at(2, 130, 10, '1 0 0 0 0 1 0 1 0'))).toHaveLength(1);
    expect(await placedOf(at(1, 100, 0) + at(2, 130, 0, '1 0 0 0 0 1 0 1 0'))).toHaveLength(2);
    expect(await placedOf(at(1, 100, 0) + at(2, 130, 0, '1 0 0 0 0.6 0.8 0 -0.8 0.6'))).toHaveLength(1);
  });

  it('stay objects of their own in a project with settings', async () => {
    expect(await placedOf(at(1, 100, 0) + at(2, 100, 10), { [SETTINGS]: '<config/>' })).toHaveLength(2);
  });
});

describe('the settings of the parts', () => {
  const read = (parts: string, name = SETTINGS) =>
    readProject(project(plain, { [name]: `<config><object id="1">${parts}</object></config>` }));

  it('have to name parts that are there', async () => {
    const normal = '<part id="1" subtype="normal_part"/>';
    const cut = (id: number) => `<part id="${id}" subtype="negative_part"/>`;
    expect((await read(normal)).project.plates).toHaveLength(1);
    expect(await problemOf(read(normal + cut(2)))).toBe('project_invalid');
    expect(await problemOf(read(normal + cut(1)))).toBe('project_invalid');
  });

  it('are found under a name in any case, and refused when there are two', async () => {
    const cut = '<part id="1" subtype="negative_part"/>';
    expect(await problemOf(read(cut, SETTINGS.toUpperCase()))).toBe('project_invalid');
    const two = project(plain, { [SETTINGS]: '<config/>', [SETTINGS.toLowerCase()]: '<config/>' });
    expect(await problemOf(readProject(two))).toBe('project_invalid');
  });
});

describe('a mesh used several times', () => {
  const rods = (parts: string) =>
    project(
      model(
        cube(1) +
          '<object id="2" type="model"><components>' +
          '<component objectid="1"/>'.repeat(3) +
          '</components></object>',
        '<item objectid="2"/>',
      ),
      { [SETTINGS]: `<config><object id="2">${parts}</object></config>` },
    );
  const part = (kind: string) => `<part id="1" subtype="${kind}"/>`;
  const kinds = async (parts: string) =>
    (await readProject(rods(parts))).shapes.plates.get(1)![0]!.object.parts.map((entry) => entry.kind);

  it('has an entry per use, or one for all of them', async () => {
    expect(await kinds(part('normal_part') + part('negative_part') + part('modifier_part'))).toEqual([
      'normal_part',
      'negative_part',
      'modifier_part',
    ]);
    expect(await kinds(part('normal_part'))).toEqual(['normal_part', 'normal_part', 'normal_part']);
  });

  it('is not guessed when the entries do not name every use', async () => {
    const two = part('normal_part') + part('negative_part');
    expect(await problemOf(readProject(rods(two)))).toBe('project_invalid');
  });
});

describe('painted colours', () => {
  it.each([
    ['4', [1], 1],
    ['8', [2], 2],
    ['0C', [3], 3],
    ['2C', [5], 5],
    ['0', [0], 0],
    // Divided once: one half in colour 2, the other as the part is.
    ['081', [0, 2], 0],
    // Four pieces, three of them in colour 1.
    ['48443', [1, 2], 1],
  ])('%s', (value, colours, main) => {
    expect(paintingOf(value)).toMatchObject({ colours, main });
  });

  it.each(['xyz', 'FC', 'C', '3', '44', '3'.repeat(100), '8'.repeat(1_000_000)])(
    '%.12s cannot be read',
    (value) => {
      expect(paintingOf(value)).toBeNull();
    },
  );
});

describe('what the author had', () => {
  it('names the settings and the filaments', async () => {
    const { filaments, settings } = (await readProject(exampleProject('two-colours.3mf'))).project;
    expect(filaments).toEqual([
      { color: '#FFFFFF', material: 'PLA' },
      { color: '#000000', material: 'PLA' },
    ]);
    expect(settings).toEqual({
      layerHeightMm: 0.28,
      walls: 7,
      infillPercent: 90,
      supports: true,
      brim: false,
      printer: 'Bambu Lab X1 Carbon 0.4 nozzle',
    });
  });

  it('takes nonsense as nothing said', async () => {
    const hints = { layer_height: 'thick', wall_loops: -1, filament_colour: ['red'], brim_type: 'auto_brim' };
    const { filaments, settings } = (await readProject(project(plain, { [HINTS]: JSON.stringify(hints) })))
      .project;
    expect(filaments).toEqual([{ color: null, material: null }]);
    expect(Object.values(settings).every((value) => value === null)).toBe(true);
    const broken = await readProject(project(plain, { [HINTS]: '{ no JSON' }));
    expect(broken.project.settings).toEqual(settings);
    // As for the bridge, a file of megabytes is no hint.
    const large = JSON.stringify({ wall_loops: 3, more: 'x'.repeat(1024 * 1024) });
    expect((await readProject(project(plain, { [HINTS]: large }))).project.settings).toEqual(settings);
  });

  it('says by plate what is not taken', async () => {
    const items = '<item objectid="1"/><item objectid="2"/>';
    const settings =
      '<config><object id="1"><metadata key="name" value="a"/><metadata key="wall_loops" value="5"/></object>' +
      '<object id="2"><metadata key="name" value="b"/><metadata key="extruder" value="1"/></object>' +
      [1, 2]
        .map(
          (id) =>
            `<plate><metadata key="plater_id" value="${id}"/><metadata key="plater_name" value=" Lid \n${id} "/>` +
            `<model_instance><metadata key="object_id" value="${id}"/><metadata key="instance_id" value="0"/>` +
            '</model_instance></plate>',
        )
        .join('') +
      '</config>';
    const changes =
      '<custom_gcodes_per_layer><plate><plate_info id="2"/><layer top_z="2" type="1"/></plate></custom_gcodes_per_layer>';
    const { plates } = (
      await readProject(
        project(model(cube(1) + cube(2), items), {
          [SETTINGS]: settings,
          'Metadata/custom_gcode_per_layer.xml': changes,
        }),
      )
    ).project;
    expect(
      plates.map(({ name, partSettings, layerChanges }) => ({ name, partSettings, layerChanges })),
    ).toEqual([
      { name: 'Lid  1', partSettings: true, layerChanges: false },
      { name: 'Lid  2', partSettings: false, layerChanges: true },
    ]);
  });

  it('says that the colours of the general form are not taken, when there are several', async () => {
    const read = async (resources: string) =>
      (await readProject(project(model(resources + cube(1), '<item objectid="1"/>')))).project.generalColours;
    const group = (...colors: string[]) =>
      `<m:colorgroup id="9">${colors.map((color) => `<m:color color="${color}"/>`).join('')}</m:colorgroup>`;
    expect(await read('')).toBe(false);
    // One colour for all of it says no more than the filament does.
    expect(await read(group('#FF0000FF', '#ff0000ff'))).toBe(false);
    expect(await read(group('#FF0000', '#0000FF'))).toBe(true);
    expect(
      await read(
        '<basematerials id="9"><base name="a" displaycolor="#FF0000"/><base name="b" displaycolor="#00FF00"/></basematerials>',
      ),
    ).toBe(true);
  });

  it('takes a picture only when it is one', async () => {
    const png = new Uint8Array(64);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    new DataView(png.buffer).setUint32(16, 256);
    new DataView(png.buffer).setUint32(20, 256);
    const huge = png.slice();
    new DataView(huge.buffer).setUint32(16, 60_000);
    const pictureOf = async (data: string | Uint8Array) =>
      (await readProject(project(plain, { 'Metadata/plate_1.png': data }))).project.plates[0]!.picture;
    expect(await pictureOf(png)).toEqual(png);
    expect(await pictureOf(huge)).toBeNull();
    expect(await pictureOf(`<svg onload="alert(1)"/>${' '.repeat(64)}`)).toBeNull();
  });
});

describe('the triangles of a plate', () => {
  const plateOf = async (name: string, number = 1) => {
    const { project: page, shapes } = await readProject(exampleProject(name));
    const plate = page.plates.find((entry) => entry.number === number)!;
    return { shapes, plate, drawn: plateModel(shapes, number, 1000)! };
  };
  const box = (positions: Float32Array) =>
    [0, 1, 2].map((axis) => {
      const values = positions.filter((_, index) => index % 3 === axis);
      return [Math.min(...values), Math.max(...values)];
    });

  it('keeps a cut-out apart from what is printed', async () => {
    const { drawn } = await plateOf('cut-out.3mf');
    expect(drawn.colours).toEqual([{ colour: 1, start: 0, count: 12 }]);
    expect(box(drawn.positions)).toEqual([
      [108, 148],
      [108, 148],
      [0, 20],
    ]);
    expect(drawn.seeThrough).toHaveLength(1);
    expect(drawn.seeThrough[0]!.colour).toBeNull();
    expect(box(drawn.seeThrough[0]!.positions)[2]).toEqual([-5, 25]);
  });

  it('sorts the triangles by their colour, painted ones too', async () => {
    const { drawn } = await plateOf('painted.3mf');
    expect(drawn.colours).toEqual([
      { colour: 1, start: 0, count: 8 },
      { colour: 2, start: 8, count: 2 },
      { colour: 3, start: 10, count: 2 },
      { colour: 4, start: 12, count: 12 },
    ]);
    // The side painted in colour 2 is the one at small y.
    expect(box(drawn.positions.slice(8 * 9, 10 * 9))[1]).toEqual([108, 108]);
  });

  it('draws every object of the plate and has a plan of it', async () => {
    const { shapes, plate, drawn } = await plateOf('plates.3mf', 2);
    expect(drawn.positions).toHaveLength(3 * 12 * 9);
    expect(plate.plan).toEqual([
      { x: 360, y: 60, width: 40, depth: 40 },
      { x: 360, y: 160, width: 40, depth: 40 },
      { x: 460, y: 60, width: 40, depth: 40 },
    ]);
    expect(plateModel(shapes, 2, 35)).toBeNull();
    expect(plateModel(shapes, 3, 1000)).toBeNull();
  });

  it('draws all plates beside each other for a look at the file, as far as their triangles are not too many', async () => {
    const { shapes } = await readProject(exampleProject('plates.3mf'));
    const all = plateModel(shapes, null, 1000)!;
    const [one, two] = [plateModel(shapes, 1, 1000)!, plateModel(shapes, 2, 1000)!];
    expect(all.positions).toHaveLength(one.positions.length + two.positions.length);
    expect(box(all.positions)[0]).toEqual([box(one.positions)[0]![0], box(two.positions)[0]![1]]);
    expect(all.seeThrough).toHaveLength(1);
    expect(plateModel(shapes, null, all.positions.length / 9)).toBeNull();
  });

  it('measures what is printed: a cut-out is no material, and takes no room', async () => {
    const measured = async (name: string) =>
      measureProject((await readProject(exampleProject(name))).shapes, 100_000);
    // 40 × 40 × 20 mm with a rod through it, which reaches out below and above.
    expect(await measured('cut-out.3mf')).toMatchObject({ sizeMm: [40, 40, 20], triangles: 12 });
    expect((await measured('cut-out.3mf'))!.volumeCm3).toBeCloseTo(32, 3);
    // A mirrored part is as much material as the other.
    const items =
      '<item objectid="1"/><item objectid="1" transform="-1 0 0 0 1 0 0 0 1 0 0 0"/><item objectid="1" transform="2 0 0 0 1 0 0 0 1 20 0 0"/>';
    const { shapes } = await readProject(project(model(cube(1), items)));
    expect(measureProject(shapes, 1000)!.volumeCm3).toBeCloseTo(4, 3);
    expect(measureProject(shapes, 35)).toBeNull();
  });

  it('keeps the outside of a mirrored part outside', async () => {
    const mirrored = '<item objectid="1" transform="-1 0 0 0 1 0 0 0 1 0 0 0"/>';
    const { shapes } = await readProject(project(model(cube(1), mirrored)));
    const { positions } = plateModel(shapes, 1, 1000)!;
    // The first triangle is of the bottom: its normal points down.
    const [ax, ay, , bx, by, , cx, cy] = positions as unknown as number[];
    expect((bx! - ax!) * (cy! - ay!) - (by! - ay!) * (cx! - ax!)).toBeLessThan(0);
  });

  it('is turned as the bridge turns it: about x, y and z in this order, after the turn of the author', async () => {
    // Scaled to three different sides, and turned by its author by 90° about x and then about z (the bridge has the
    // same case: test/slicing/project/hostile.test.ts).
    const items = '<item objectid="1" transform="0 2 0 0 0 1 3 0 0 7 7 7"/>';
    const { shapes } = await readProject(project(model(cube(1), items)));
    const { positions } = plateModel(shapes, 1, 1000)!;
    /** The corners of the box in the project's order, as the stage turns them. */
    const turned = (rotation: { x: number; y: number; z: number }) => {
      const quat = quatOfRotation(rotation);
      return Array.from({ length: positions.length / 3 }, (_, i) =>
        rotateVector(quat, Array.from(positions.subarray(i * 3, i * 3 + 3)) as unknown as Vec3),
      );
    };
    const size = (points: Vec3[]) =>
      [0, 1, 2].map((axis) => {
        const values = points.map((point) => point[axis]!);
        return Math.round((Math.max(...values) - Math.min(...values)) * 1000) / 1000;
      });
    expect(size(turned({ x: 0, y: 0, z: 0 }))).toEqual([30, 20, 10]);
    expect(size(turned({ x: 90, y: 0, z: 0 }))).toEqual([30, 10, 20]);
    expect(size(turned({ x: 0, y: 90, z: 0 }))).toEqual([10, 20, 30]);
    expect(size(turned({ x: 90, y: 0, z: 90 }))).toEqual([10, 30, 20]);
    // Not only the size: about x (y becomes z), about y (z becomes x), about z (x becomes y).
    const [x, y, z] = positions as unknown as [number, number, number];
    const all = turned({ x: 90, y: 90, z: 90 })[0]!;
    // (x, y, z) → (x, −z, y) → (y, −z, −x) → (z, y, −x)
    expect(all.map((value) => Math.round(value * 1000) / 1000 + 0)).toEqual([z, y, -x]);
  });
});
