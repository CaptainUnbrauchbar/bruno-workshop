// The filaments for the colours of a project's plate, for both slicing pages: a proposal for every colour until the
// person chooses, "print in one colour", and what still keeps the choice from being sliced.

import { useCallback, useMemo, useState } from 'react';
import type { Project, ProjectPlate } from '../../lib/project';
import {
  colourProblems,
  materialKeyOf,
  proposeFilaments,
  type ColourFilament,
  type ColourProblem,
} from '../../lib/projectColours';

/** A material in a colour, without a spool: the pre-flight of the release finds one. */
export const plainFilament = (material: string, color: string | null): ColourFilament => ({
  key: `material ${materialKeyOf(material)} ${color}`,
  choice: { kind: 'material', material, color_hex: color },
  spoolId: null,
  name: material,
  place: null,
  material,
  color,
  grams: null,
});

/** What an earlier slicing printed the colours with (the fields both APIs have). */
export interface UsedFilament {
  colours: number[];
  spool_id: number | null;
  material: string | null;
  color_hex: string | null;
}

export interface Colours {
  /** The colours of the plate; none for an STL. */
  all: readonly number[];
  /** The plate has several: rows, the switch and a filament each. */
  several: boolean;
  /** Everything in one filament: chosen, or the only way. */
  one: boolean;
  /** Why only one colour is possible: the painting cannot be read, or the printer takes one filament. */
  forced: 'paint' | 'max' | null;
  chosen: ReadonlyMap<number, ColourFilament>;
  problems: ColourProblem[];
  setOne: (one: boolean) => void;
  pick: (colour: number, filament: ColourFilament) => void;
  /** Takes over what an earlier slicing used. */
  adopt: <T extends UsedFilament>(used: readonly T[], find: (used: T) => ColourFilament | null) => void;
}

const NONE: readonly number[] = [];

export function useColours({
  project,
  plate,
  candidates,
  max,
  material,
  plain,
}: {
  project: Project | null;
  plate: ProjectPlate | null;
  /** What can be chosen, in the order it is offered. */
  candidates: readonly ColourFilament[];
  max: number;
  /** The material the request asks for. */
  material: string | null;
  /** A material without a spool may be chosen: proposed where there is no spool. */
  plain: boolean;
}): Colours {
  const [own, setOwn] = useState<ReadonlyMap<number, ColourFilament>>(new Map());
  const [wished, setWished] = useState<string | null>(null);
  const [wantsOne, setOne] = useState(false);
  const all = plate?.colours ?? NONE;
  const several = all.length > 1;
  const forced = !several ? null : plate?.paintUnreadable ? 'paint' : max <= 1 ? 'max' : null;

  const chosen = useMemo(() => {
    const filaments = project?.filaments ?? [];
    const authors = all.map((colour) => filaments[colour - 1]?.material ?? null).find(Boolean) ?? null;
    let offered = candidates;
    const wanted = wished ?? (candidates.length === 0 ? (material ?? authors ?? 'PLA') : null);
    if (
      plain &&
      wanted &&
      !candidates.some((entry) => materialKeyOf(entry.material) === materialKeyOf(wanted))
    ) {
      offered = [
        ...candidates,
        ...all.map((colour) => plainFilament(wanted, filaments[colour - 1]?.color ?? null)),
      ];
    }
    const proposal = proposeFilaments(all, filaments, offered, { max, wished: [wished, material] });
    return new Map(
      all.flatMap((colour) => {
        const filament = own.get(colour) ?? proposal.get(colour);
        return filament ? [[colour, filament] as const] : [];
      }),
    );
  }, [project, all, candidates, max, material, plain, own, wished]);

  const pick = useCallback((colour: number, filament: ColourFilament) => {
    const key = materialKeyOf(filament.material);
    setWished(filament.material);
    // One material per print: choices of another one are open again and follow this one.
    setOwn(
      (before) =>
        new Map([
          ...[...before].filter(([, entry]) => materialKeyOf(entry.material) === key),
          [colour, filament],
        ]),
    );
  }, []);
  const adopt = useCallback<Colours['adopt']>((used, find) => {
    // One filament for several colours: that is what "print in one colour" gives.
    setOne(used.length === 1 && used[0]!.colours.length > 1);
    if (used.length < 2) return;
    setWished(used[0]!.material);
    setOwn(
      new Map(
        used.flatMap((entry) => {
          const filament = find(entry);
          return filament ? entry.colours.map((colour) => [colour, filament] as const) : [];
        }),
      ),
    );
  }, []);

  const one = forced !== null || (several && wantsOne);
  return {
    all,
    several,
    one,
    forced,
    chosen,
    problems: useMemo(
      () => (several && !one ? colourProblems(all, chosen, max) : []),
      [several, one, all, chosen, max],
    ),
    setOne,
    pick,
    adopt,
  };
}
