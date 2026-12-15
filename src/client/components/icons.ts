// Pictograms of our own (design "Werkbank", docs/DESIGN.md in the umbrella repo), drawn like Lucide (24 × 24,
// stroke) and built with its factory, so they take the same props as every other icon.
import { createLucideIcon } from 'lucide-react';

/** The 3D printer: housing on a base, toolhead on the gantry, the bed with a part. Never a paper-printer symbol. */
export const Printer3D = createLucideIcon('printer-3d', [
  ['path', { d: 'M4 21V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v16', key: 'housing' }],
  ['path', { d: 'M2.5 21h19', key: 'base' }],
  ['path', { d: 'M4 7.5h16', key: 'gantry' }],
  ['path', { d: 'M10.5 7.5h3l-.5 2.5h-2z', key: 'head' }],
  ['path', { d: 'M12 10v1', key: 'nozzle' }],
  ['path', { d: 'M7 17.5h10', key: 'bed' }],
  ['path', { d: 'M9.5 17.5v-3.5h5v3.5', key: 'part' }],
]);

/** The workshop shelf: the inventory. */
export const Shelf = createLucideIcon('shelf', [
  ['path', { d: 'M3 3v18M21 3v18M3 12h18M3 21h18', key: 'frame' }],
  ['path', { d: 'M6 12V7h5v5M13 21v-5h5v5', key: 'boxes' }],
]);

/** A hex nut: parts in the inventory (filament has the spool). */
export const Nut = createLucideIcon('nut', [
  ['path', { d: 'M12 2.5 20.5 7.5v9L12 21.5l-8.5-5v-9z', key: 'hex' }],
  ['circle', { cx: '12', cy: '12', r: '3.2', key: 'hole' }],
]);
