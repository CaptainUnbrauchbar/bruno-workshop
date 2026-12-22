// The colours painted on a triangle (`paint_color`), as far as the app shows them: which ones there are, and the one
// that covers most of it. By the format's behaviour (docs of the bridge's trials), not from any slicer's code:
//
// The value is a row of hex digits read from its end. A digit whose lower two bits are 0 paints its piece as a whole;
// the upper two bits are the colour – 0 the part's own, 1, 2, and 3 for "3 more than the next digit". Any other digit
// divides the piece along that many sides into one piece more than that, which follow each in the same way.

/** As the bridge reads them: the longest value and the deepest division. */
const MAX_DIGITS = 64 * 1024;
const MAX_LEVELS = 64;
/** As the digit after a "higher colour", 15 begins a longer form nobody has settled. */
const LONGER_FORM = 15;

export interface Painting {
  /** Every colour in it, 0 for the part's own. */
  colours: readonly number[];
  /** The colour of the largest share, for a view that paints whole triangles. */
  main: number;
  /** Several pieces: `main` is a simplification unless all of them have one colour. */
  divided: boolean;
}

/** Nearly every triangle of a painted model carries one of a few short values. */
const known = new Map<string, Painting | null>();
const KNOWN_CHARS = 4;

/** `null` for a value that cannot be read: the plate then counts as painted in every colour. */
export function paintingOf(value: string): Painting | null {
  if (value.length > KNOWN_CHARS) return read(value);
  let painting = known.get(value);
  if (painting === undefined) {
    painting = read(value);
    known.set(value, painting);
  }
  return painting;
}

function read(value: string): Painting | null {
  if (value.length > MAX_DIGITS || !/^[0-9A-Fa-f]+$/.test(value)) return null;
  let at = value.length;
  const digit = () => (at > 0 ? Number.parseInt(value[(at -= 1)]!, 16) : -1);
  const shares = new Map<number, number>();
  const piece = (share: number, level: number): boolean => {
    const code = digit();
    if (code < 0 || level > MAX_LEVELS) return false;
    const pieces = (code & 3) + 1;
    if (pieces > 1) {
      for (let i = 0; i < pieces; i += 1) if (!piece(share / pieces, level + 1)) return false;
      return true;
    }
    let colour = code >> 2;
    if (colour === 3) {
      const more = digit();
      if (more < 0 || more === LONGER_FORM) return false;
      colour += more;
    }
    shares.set(colour, (shares.get(colour) ?? 0) + share);
    return true;
  };
  if (!piece(1, 0) || at !== 0) return null;
  const colours = [...shares.keys()].sort((a, b) => a - b);
  const main = colours.reduce((best, colour) => (shares.get(colour)! > shares.get(best)! ? colour : best));
  return { colours, main, divided: colours.length > 1 };
}
