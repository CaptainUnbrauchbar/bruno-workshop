// The transforms and boxes of a 3MF project: twelve numbers, a point as a row before the matrix (3MF core
// specification, 3.3).

import type { Box, Matrix } from './types';

export const IDENTITY: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

/** First `inner`, then `outer`. */
export function combine(inner: Matrix, outer: Matrix): Matrix {
  const result: number[] = [];
  for (let row = 0; row < 4; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      let value = row === 3 ? outer[9 + column]! : 0;
      for (let k = 0; k < 3; k += 1) value += inner[row * 3 + k]! * outer[k * 3 + column]!;
      result.push(value);
    }
  }
  return result;
}

/** Around nothing yet. */
export const emptyBox = (): Box => ({
  min: [Infinity, Infinity, Infinity],
  max: [-Infinity, -Infinity, -Infinity],
});

export function addPoint({ min, max }: Box, x: number, y: number, z: number): void {
  if (x < min[0]) min[0] = x;
  if (y < min[1]) min[1] = y;
  if (z < min[2]) min[2] = z;
  if (x > max[0]) max[0] = x;
  if (y > max[1]) max[1] = y;
  if (z > max[2]) max[2] = z;
}

/** Adds the corners of `box` after `m`: never too small, for a tilted part a little too large. */
export function addBox(to: Box, box: Box, m: Matrix): void {
  for (const x of [box.min[0], box.max[0]])
    for (const y of [box.min[1], box.max[1]])
      for (const z of [box.min[2], box.max[2]])
        addPoint(
          to,
          x * m[0]! + y * m[3]! + z * m[6]! + m[9]!,
          x * m[1]! + y * m[4]! + z * m[7]! + m[10]!,
          x * m[2]! + y * m[5]! + z * m[8]! + m[11]!,
        );
}

/** Whether the lowest point of a box after `m` is the lowest one of what is in it: no tilt, only turns about z. */
export const heightIsExact = (m: Matrix): boolean =>
  [m[2]!, m[5]!, m[8]!].filter((value) => Math.abs(value) > 1e-9).length <= 1;
