// A small ZIP writer for the tests of the project reader: packed entries, and archives that lie.

import { deflateRawSync } from 'node:zlib';

export interface ZipEntry {
  name: string;
  data: string | Uint8Array;
  /** Stored as it is; otherwise packed. */
  stored?: boolean;
  /** The unpacked size the directory gives, when it lies. */
  says?: number;
  encrypted?: boolean;
  /** The sizes and the place in the ZIP64 extra field. */
  zip64?: boolean;
}

export function zip(entries: readonly ZipEntry[], count = entries.length): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const { name, data, stored, says, encrypted, zip64 } of entries) {
    const raw = Buffer.from(data);
    const packed = stored ? raw : deflateRawSync(raw);
    const nameBytes = Buffer.from(name);
    const size = says ?? raw.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt16LE(nameBytes.length, 26);
    const extra = zip64 ? Buffer.alloc(28) : Buffer.alloc(0);
    if (zip64) {
      extra.writeUInt16LE(1, 0);
      extra.writeUInt16LE(24, 2);
      extra.writeBigUInt64LE(BigInt(size), 4);
      extra.writeBigUInt64LE(BigInt(packed.length), 12);
      extra.writeBigUInt64LE(BigInt(offset), 20);
    }
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(encrypted ? 1 : 0, 8);
    central.writeUInt16LE(stored ? 0 : 8, 10);
    central.writeUInt32LE(zip64 ? 0xffffffff : packed.length, 20);
    central.writeUInt32LE(zip64 ? 0xffffffff : size, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(extra.length, 30);
    central.writeUInt32LE(zip64 ? 0xffffffff : offset, 42);
    locals.push(local, nameBytes, packed);
    centrals.push(central, nameBytes, extra);
    offset += local.length + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Math.min(count, 0xfffe), 8);
  end.writeUInt16LE(Math.min(count, 0xfffe), 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

const RELATIONSHIPS =
  '<Relationships><Relationship Target="/3D/3dmodel.model" Id="rel-1" ' +
  'Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';

const CORNERS = [0, 1].flatMap((z) => [0, 1].flatMap((y) => [0, 1].map((x) => [x, y, z] as const)));
const SIDES = [
  '0 2 1',
  '1 2 3',
  '4 5 6',
  '5 7 6',
  '0 1 4',
  '1 5 4',
  '2 6 3',
  '3 6 7',
  '0 4 2',
  '2 4 6',
].concat(['1 3 5', '3 7 5']);

/** A cube of `side` mm from the origin; `paint` by the number of the triangle. */
export function cube(id: number, side = 10, paint: Record<number, string> = {}): string {
  const vertices = CORNERS.map(([x, y, z]) => `<vertex x="${x * side}" y="${y * side}" z="${z * side}"/>`);
  const triangles = SIDES.map((side3, index) => {
    const [a, b, c] = side3.split(' ');
    const color = paint[index] === undefined ? '' : ` paint_color="${paint[index]}"`;
    return `<triangle v1="${a}" v2="${b}" v3="${c}"${color}/>`;
  });
  return `<object id="${id}" type="model"><mesh><vertices>${vertices.join('')}</vertices><triangles>${triangles.join('')}</triangles></mesh></object>`;
}

export const model = (resources: string, items: string) =>
  `<?xml version="1.0"?><model unit="millimeter"><resources>${resources}</resources><build>${items}</build></model>`;

/** A 3MF of this root model and other files. */
export function project(root: string, more: Record<string, string | Uint8Array> = {}): Uint8Array {
  return zip([
    { name: '_rels/.rels', data: RELATIONSHIPS },
    { name: '3D/3dmodel.model', data: root },
    ...Object.entries(more).map(([name, data]) => ({ name, data })),
  ]);
}
