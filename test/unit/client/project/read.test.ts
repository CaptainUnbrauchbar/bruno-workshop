import { describe, expect, it } from 'vitest';
import { openArchive } from '../../../../src/client/lib/project/archive';
import { ProjectError } from '../../../../src/client/lib/project/error';
import { plateModel, platePlan } from '../../../../src/client/lib/project/geometry';
import { paintingOf } from '../../../../src/client/lib/project/paint';
import { readProject } from '../../../../src/client/lib/project/read';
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
    expect((await readProject(project(root))).plates).toHaveLength(1);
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
    (await readProject(rods(parts))).objects[0]!.parts.map((entry) => entry.kind);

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

  it.each(['xyz', 'FC', 'C', '3', '44', '3'.repeat(100)])('%s cannot be read', (value) => {
    expect(paintingOf(value)).toBeNull();
  });
});

describe('what the author had', () => {
  it('names the settings and the filaments', async () => {
    const { filaments, settings } = await readProject(exampleProject('two-colours.3mf'));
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
    const { filaments, settings } = await readProject(project(plain, { [HINTS]: JSON.stringify(hints) }));
    expect(filaments).toEqual([{ color: null, material: null }]);
    expect(Object.values(settings).every((value) => value === null)).toBe(true);
    const broken = await readProject(project(plain, { [HINTS]: '{ no JSON' }));
    expect(broken.settings).toEqual(settings);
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
    const { plates } = await readProject(
      project(model(cube(1) + cube(2), items), {
        [SETTINGS]: settings,
        'Metadata/custom_gcode_per_layer.xml': changes,
      }),
    );
    expect(
      plates.map(({ name, partSettings, layerChanges }) => ({ name, partSettings, layerChanges })),
    ).toEqual([
      { name: 'Lid  1', partSettings: true, layerChanges: false },
      { name: 'Lid  2', partSettings: false, layerChanges: true },
    ]);
  });

  it('takes a picture only when it is one', async () => {
    const png = new Uint8Array(64);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    new DataView(png.buffer).setUint32(16, 256);
    new DataView(png.buffer).setUint32(20, 256);
    const huge = png.slice();
    new DataView(huge.buffer).setUint32(16, 60_000);
    const pictureOf = async (data: string | Uint8Array) =>
      (await readProject(project(plain, { 'Metadata/plate_1.png': data }))).plates[0]!.picture;
    expect(await pictureOf(png)).toEqual(png);
    expect(await pictureOf(huge)).toBeNull();
    expect(await pictureOf(`<svg onload="alert(1)"/>${' '.repeat(64)}`)).toBeNull();
  });
});

describe('the triangles of a plate', () => {
  const plateOf = async (name: string, number = 1) => {
    const read = await readProject(exampleProject(name));
    const plate = read.plates.find((entry) => entry.number === number)!;
    return { read, plate, drawn: plateModel(read, plate, 1000)! };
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
    const { read, plate, drawn } = await plateOf('plates.3mf', 2);
    expect(drawn.positions).toHaveLength(3 * 12 * 9);
    expect(platePlan(read, plate)).toEqual([
      { x: 360, y: 60, width: 40, depth: 40, colour: 1 },
      { x: 360, y: 160, width: 40, depth: 40, colour: 1 },
      { x: 460, y: 60, width: 40, depth: 40, colour: 2 },
    ]);
    expect(plateModel(read, plate, 35)).toBeNull();
  });

  it('keeps the outside of a mirrored part outside', async () => {
    const mirrored = '<item objectid="1" transform="-1 0 0 0 1 0 0 0 1 0 0 0"/>';
    const read = await readProject(project(model(cube(1), mirrored)));
    const { positions } = plateModel(read, read.plates[0]!, 1000)!;
    // The first triangle is of the bottom: its normal points down.
    const [ax, ay, , bx, by, , cx, cy] = positions as unknown as number[];
    expect((bx! - ax!) * (cy! - ay!) - (by! - ay!) * (cx! - ax!)).toBeLessThan(0);
  });
});
