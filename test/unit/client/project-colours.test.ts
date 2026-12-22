import { describe, expect, it } from 'vitest';
import type { ProjectFilament } from '../../../src/client/lib/project/types';
import {
  colourDistance,
  colourProblems,
  materialKeyOf,
  proposeFilaments,
  type ColourFilament,
} from '../../../src/client/lib/projectColours';

const filament = (
  key: string,
  color: string | null,
  { material = 'PLA', place = null as string | null } = {},
): ColourFilament => ({
  key,
  choice: { kind: 'spool', spool_id: 1 },
  spoolId: 1,
  name: key,
  place,
  material,
  color,
  grams: 500,
});
const project = (...colors: string[]): ProjectFilament[] =>
  colors.map((color) => ({ color, material: 'PLA' }));

const WHITE = filament('white', '#FFFFFF', { place: 'A1' });
const BLACK = filament('black', '#1A1A1A', { place: 'A2' });
const RED = filament('red', '#C1121F', { place: 'A3' });
const PETG = filament('petg red', '#FF0000', { material: 'PETG', place: 'A4' });
const SHELF_BLUE = filament('blue', '#0A3D91');
const SHELF_CREAM = filament('cream', '#FFFDF5');

const keys = (proposal: Map<number, ColourFilament>) =>
  Object.fromEntries([...proposal].map(([colour, entry]) => [colour, entry.key]));

describe('the proposal for the colours of a project', () => {
  it('is the nearest colour, all of the material of the author', () => {
    const proposal = proposeFilaments(
      [1, 2, 3],
      project('#F0F0F0', '#FF0000', '#000000'),
      [BLACK, PETG, RED, WHITE],
      {
        max: 4,
      },
    );
    expect(keys(proposal)).toEqual({ 1: 'white', 2: 'red', 3: 'black' });
  });

  it('takes a spool from the shelf only when none in the AMS comes near', () => {
    const candidates = [WHITE, BLACK, RED, SHELF_BLUE, SHELF_CREAM];
    const proposal = proposeFilaments([1, 2], project('#FFFDF5', '#0A3D91'), candidates, { max: 4 });
    expect(keys(proposal)).toEqual({ 1: 'white', 2: 'blue' });
  });

  it('follows the material the person wished, with whatever colours it has', () => {
    const proposal = proposeFilaments([1, 2], project('#FFFFFF', '#FF0000'), [WHITE, RED, PETG], {
      max: 4,
      wished: [null, 'PETG'],
    });
    expect(keys(proposal)).toEqual({ 1: 'petg red', 2: 'petg red' });
  });

  it('stays within the filaments a print may have', () => {
    const colors = project('#FFFFFF', '#111111', '#FF0000', '#0000FF', '#DDDDDD', '#990000');
    const proposal = proposeFilaments([1, 2, 3, 4, 5, 6], colors, [WHITE, BLACK, RED, SHELF_BLUE], {
      max: 3,
    });
    expect(proposal.size).toBe(6);
    expect(new Set([...proposal.values()].map((entry) => entry.key)).size).toBe(3);
    expect(colourProblems([1, 2, 3, 4, 5, 6], proposal, 3)).toEqual([]);
  });

  it('takes what is loaded when nothing of the author’s material is, and leaves nothing out without a colour', () => {
    expect(keys(proposeFilaments([1], project('#FF0000'), [PETG, SHELF_BLUE], { max: 4 }))).toEqual({
      1: 'petg red',
    });
    expect(keys(proposeFilaments([1, 7], [], [WHITE, BLACK], { max: 4 }))).toHaveProperty('7');
    expect(proposeFilaments([1], project('#FF0000'), [], { max: 4 }).size).toBe(0);
  });
});

describe('what keeps the filaments from being sliced', () => {
  it('names a colour without one, mixed materials, and too many', () => {
    expect(colourProblems([1, 2], new Map([[1, WHITE]]), 4)).toEqual([{ kind: 'missing', colours: [2] }]);
    expect(
      colourProblems(
        [1, 2, 3],
        new Map([
          [1, WHITE],
          [2, PETG],
          [3, WHITE],
        ]),
        1,
      ),
    ).toEqual([
      { kind: 'materials', materials: ['PLA', 'PETG'] },
      { kind: 'too_many', count: 2, max: 1 },
    ]);
  });

  it('tells materials apart as the bridge does', () => {
    expect(materialKeyOf(' pla ')).toBe('PLA');
    expect(materialKeyOf('PLA-CF')).not.toBe(materialKeyOf('PLA'));
    expect(materialKeyOf(' ')).toBeNull();
  });

  it('sees how far colours are apart', () => {
    expect(colourDistance('#123456', '#123456')).toBe(0);
    expect(colourDistance('#000000', '#FFFFFF')).toBeCloseTo(100, 0);
    expect(colourDistance('#FF0000', '#CC0000')).toBeLessThan(colourDistance('#FF0000', '#00FF00'));
    expect(colourDistance(null, '#FFFFFF')).toBeGreaterThan(50);
  });
});
