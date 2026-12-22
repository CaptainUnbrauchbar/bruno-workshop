// What the author of a 3MF project had set, to compare with the chosen profile, and what of it is not taken over:
// nothing of a project but its shapes and colours reaches the slicer (docs/SLICING_3MF.md in the umbrella repo).

import { useT, type Messages } from '../../i18n';
import { formatNumber } from '../../lib/format';
import type { Project, ProjectPlate } from '../../lib/project';

/** "0.28 mm · 7 walls · 90 % infill · with supports"; empty when the file does not say. */
export function authorFacts({ settings }: Project, t: Messages): string[] {
  const a = t.slicing.project.author;
  return [
    settings.layerHeightMm === null ? null : a.layer(formatNumber(settings.layerHeightMm)),
    settings.walls === null ? null : a.walls(settings.walls),
    settings.infillPercent === null ? null : a.infill(formatNumber(settings.infillPercent)),
    settings.supports === null ? null : settings.supports ? a.supports : a.noSupports,
    settings.brim === null ? null : settings.brim ? a.brim : a.noBrim,
  ].filter((fact) => fact !== null);
}

export function notTaken(plate: ProjectPlate, t: Messages): string[] {
  const a = t.slicing.project.author;
  return [plate.partSettings ? a.partSettings : null, plate.layerChanges ? a.layerChanges : null].filter(
    (entry) => entry !== null,
  );
}

export const hasAuthorSettings = (project: Project, plate: ProjectPlate, t: Messages): boolean =>
  authorFacts(project, t).length > 0 || notTaken(plate, t).length > 0;

export function AuthorSettings({ project, plate }: { project: Project; plate: ProjectPlate }) {
  const t = useT();
  const a = t.slicing.project.author;
  const facts = authorFacts(project, t);
  const lost = notTaken(plate, t);
  return (
    <div className="space-y-3">
      {facts.length > 0 && (
        <div className="space-y-1">
          <p className="text-[15px]">{facts.join(' · ')}</p>
          <p className="muted text-xs">
            {[a.note, project.settings.printer ? a.printer(project.settings.printer) : null]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
      )}
      {lost.length > 0 && (
        <div className="rounded-field bg-warn-soft p-3 text-warn">
          <p className="text-[13px] font-semibold">{a.notTaken}</p>
          <ul className="text-[13px]">
            {lost.map((entry) => (
              <li key={entry}>{entry}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
