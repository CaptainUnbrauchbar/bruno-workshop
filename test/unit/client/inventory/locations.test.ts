import { describe, expect, it } from 'vitest';
import './setup';
import {
  buildLocationIndex,
  moveTargets,
  subtreeItemCounts,
} from '../../../../src/client/lib/inventory/locations';
import { makeItem, makeLocation } from '../../inventory/fixtures';

// Tree order as in GET /api/locations: Regal › Kiste › Fach, next to it Box.
const locations = [
  makeLocation({ id: 1, name: 'Regal' }),
  makeLocation({ id: 2, name: 'Kiste', parent_id: 1, depth: 1 }),
  makeLocation({ id: 3, name: 'Fach', parent_id: 2, depth: 2 }),
  makeLocation({ id: 4, name: 'Box' }),
];
const ids = (list: Iterable<{ id: number } | number>) =>
  [...list].map((x) => (typeof x === 'number' ? x : x.id)).sort();

describe('buildLocationIndex', () => {
  const index = buildLocationIndex(locations);

  it('knows the children per location and the roots', () => {
    expect(ids(index.children.get(null) ?? [])).toEqual([1, 4]);
    expect(ids(index.children.get(2) ?? [])).toEqual([3]);
    expect(index.children.get(3)).toBeUndefined();
  });

  it('ancestors: chain from the root to the location', () => {
    expect(index.ancestors(3).map((l) => l.name)).toEqual(['Regal', 'Kiste', 'Fach']);
    expect(index.ancestors(4).map((l) => l.name)).toEqual(['Box']);
    expect(index.ancestors(99)).toEqual([]);
  });

  it('subtreeIds: location with all its sub-locations', () => {
    expect(ids(index.subtreeIds(1))).toEqual([1, 2, 3]);
    expect(ids(index.subtreeIds(3))).toEqual([3]);
  });

  it('does not hang on broken data (cycle)', () => {
    const cyclic = buildLocationIndex([
      makeLocation({ id: 1, name: 'A', parent_id: 2 }),
      makeLocation({ id: 2, name: 'B', parent_id: 1 }),
    ]);
    expect(cyclic.ancestors(1)).toHaveLength(2);
    expect(ids(cyclic.subtreeIds(1))).toEqual([1, 2]);
  });
});

describe('subtreeItemCounts', () => {
  it('counts items including sub-locations, items without a location count nowhere', () => {
    const items = [
      makeItem({ id: 1, name: 'a', location_id: 3 }),
      makeItem({ id: 2, name: 'b', location_id: 3 }),
      makeItem({ id: 3, name: 'c', location_id: 1 }),
      makeItem({ id: 4, name: 'd', location_id: null }),
    ];
    const counts = subtreeItemCounts(locations, items);
    expect(Object.fromEntries(counts)).toEqual({ 1: 3, 2: 2, 3: 2, 4: 0 });
  });
});

describe('moveTargets', () => {
  it('excludes the location itself and its sub-locations', () => {
    expect(ids(moveTargets(locations, 1))).toEqual([4]);
    expect(ids(moveTargets(locations, 2))).toEqual([1, 4]);
    expect(ids(moveTargets(locations, 4))).toEqual([1, 2, 3]);
  });
});
