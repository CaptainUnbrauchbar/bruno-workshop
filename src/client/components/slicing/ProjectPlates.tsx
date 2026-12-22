// The plates of a 3MF project to choose from: the picture the file has of each (else its objects seen from above),
// the number of objects, and whether it is sliced already. Shown only for a project with several; one plate is sliced
// at a time. The 3D preview of a file has it as a strip below the model. The type of the plate on the printer's bed is PlatePicker.tsx.

import { useEffect, useMemo, useState } from 'react';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';
import { formatNumber } from '../../lib/format';
import type { Project, ProjectPlate } from '../../lib/project';

/** The bed's side in mm: the frame of a plan unless the objects reach further. */
const BED_MM = 256;

export function PlatePicture({ plate, className }: { plate: ProjectPlate; className?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!plate.picture) return setUrl(null);
    const next = URL.createObjectURL(new Blob([plate.picture], { type: 'image/png' }));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [plate]);
  const plan = useMemo(() => {
    const boxes = plate.plan;
    if (plate.picture || boxes.length === 0) return null;
    const minX = Math.min(...boxes.map((box) => box.x));
    const maxX = Math.max(...boxes.map((box) => box.x + box.width));
    const minY = Math.min(...boxes.map((box) => box.y));
    const maxY = Math.max(...boxes.map((box) => box.y + box.depth));
    const side = Math.max(BED_MM, maxX - minX, maxY - minY);
    return { boxes, side, x: (minX + maxX - side) / 2, y: (minY + maxY - side) / 2 };
  }, [plate]);
  return (
    <span
      aria-hidden
      className={cn(
        'flex aspect-square items-center justify-center overflow-hidden rounded-control bg-sunk',
        className,
      )}
    >
      {url ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-contain"
          onError={() => setUrl(null)}
        />
      ) : (
        plan && (
          // Seen from above: the bed's y goes up, the picture's down.
          <svg viewBox={`0 0 ${plan.side} ${plan.side}`} className="size-full p-[8%]">
            {plan.boxes.map((box, index) => (
              <rect
                key={index}
                x={box.x - plan.x}
                y={plan.side - (box.y - plan.y) - box.depth}
                width={box.width}
                height={box.depth}
                rx={3}
                className="fill-line-strong"
              />
            ))}
          </svg>
        )
      )}
    </span>
  );
}

/** "Plate 2", with the name its author gave it. */
export function usePlateTitle(): (plate: Pick<ProjectPlate, 'number' | 'name'>) => string {
  const t = useT();
  return (plate) => {
    const title = t.slicing.project.plates.plate(formatNumber(plate.number));
    return plate.name ? `${title} · ${plate.name}` : title;
  };
}

export function ProjectPlates({
  project,
  value,
  sliced,
  onChange,
  strip = false,
}: {
  project: Project;
  value: number | null;
  /** The plates that have a result, where they are sliced. */
  sliced?: ReadonlySet<number>;
  onChange: (plate: number) => void;
  /** One low row that scrolls sideways. */
  strip?: boolean;
}) {
  const t = useT();
  const p = t.slicing.project.plates;
  const title = usePlateTitle();
  return (
    <div
      className={strip ? 'flex gap-2 overflow-x-auto pb-1' : 'grid grid-cols-2 gap-2 sm:grid-cols-3'}
      role="radiogroup"
      aria-label={p.title}
    >
      {project.plates.map((plate) => {
        const active = plate.number === value;
        return (
          <button
            key={plate.number}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={[title(plate), p.objects(plate.objects), sliced?.has(plate.number) ? p.sliced : null]
              .filter(Boolean)
              .join(' · ')}
            className={cn(
              'flex min-w-0 flex-col gap-2 rounded-field border p-2 text-left transition',
              strip && 'w-28 shrink-0',
              active ? 'border-[1.5px] border-mark bg-accent-soft' : 'border-line bg-surface hover:bg-raised',
            )}
            onClick={() => onChange(plate.number)}
          >
            <PlatePicture plate={plate} className="w-full" />
            <span className="min-w-0 px-1 pb-1">
              <span className="block text-[15px] font-semibold">{p.plate(formatNumber(plate.number))}</span>
              {plate.name && <span className="block truncate text-[13px]">{plate.name}</span>}
              <span className="muted block text-xs">{p.objects(plate.objects)}</span>
              {sliced?.has(plate.number) && (
                <span className="led led-done mt-1 inline-block text-xs">{p.sliced}</span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
