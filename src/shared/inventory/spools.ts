// Empty weights of filament spools per manufacturer (estimates from the maintainer's list, 2026-12-11).
// Suggestions in the form only: weighing an empty spool is more accurate.

import type { Language } from '../i18n/core';

export interface SpoolWeight {
  hersteller: string;
  /** Kind of spool per language, when a manufacturer has several (e.g. cardboard/plastic). */
  spule?: Record<Language, string>;
  leergewicht_g: number;
}

const CARDBOARD = { en: 'Cardboard', de: 'Karton' };
const PLASTIC = { en: 'Plastic', de: 'Kunststoff' };
const named = (name: string) => ({ en: name, de: name });

export const SPOOL_WEIGHTS: readonly SpoolWeight[] = [
  { hersteller: 'Bambu Lab', leergewicht_g: 256 },
  { hersteller: '3D Fuel', leergewicht_g: 264 },
  { hersteller: '3D Solutech', leergewicht_g: 173 },
  { hersteller: 'Amolen', leergewicht_g: 190 },
  { hersteller: 'Atomic Filament', leergewicht_g: 306 },
  { hersteller: 'Cookie Cad', leergewicht_g: 175 },
  { hersteller: 'Colorfabb', leergewicht_g: 236 },
  { hersteller: 'Creality', leergewicht_g: 140 },
  { hersteller: 'eSun', leergewicht_g: 224 },
  { hersteller: 'Jessie (Printed Solid)', spule: CARDBOARD, leergewicht_g: 276 },
  { hersteller: 'Jessie (Printed Solid)', spule: PLASTIC, leergewicht_g: 297 },
  {
    hersteller: 'Inland',
    spule: { en: 'Black plastic (discontinued)', de: 'Kunststoff schwarz (läuft aus)' },
    leergewicht_g: 225,
  },
  {
    hersteller: 'Inland',
    spule: { en: 'Clear plastic (Rainbow)', de: 'Kunststoff transparent (Rainbow)' },
    leergewicht_g: 215,
  },
  { hersteller: 'Inland', spule: CARDBOARD, leergewicht_g: 142 },
  { hersteller: 'Eryone', leergewicht_g: 267 },
  { hersteller: 'Fillamentum', leergewicht_g: 230 },
  { hersteller: 'Hatchbox', leergewicht_g: 225 },
  { hersteller: 'Matter Hackers', spule: named('Build Series'), leergewicht_g: 215 },
  { hersteller: 'Matter Hackers', spule: named('Quantum'), leergewicht_g: 217 },
  { hersteller: 'Overture', leergewicht_g: 237 },
  { hersteller: 'Polymaker', spule: CARDBOARD, leergewicht_g: 145 },
  { hersteller: 'Printerior', spule: CARDBOARD, leergewicht_g: 113 },
  { hersteller: 'Prusament', leergewicht_g: 201 },
  { hersteller: 'Raise3D', leergewicht_g: 246 },
  { hersteller: 'StrongHero 3D', leergewicht_g: 151 },
  { hersteller: 'SunLu', leergewicht_g: 133 },
  { hersteller: 'Ziro', leergewicht_g: 165 },
  { hersteller: 'ZYltech', leergewicht_g: 179 },
];

/** Comparison key: lower-case letters and digits only (“eSUN” = “esun”, “Matter Hackers” = “MatterHackers”). */
function brandKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Name with and without the addition in brackets: “Jessie (Printed Solid)” also matches “Jessie”. */
function brandKeys(name: string): string[] {
  return [brandKey(name), brandKey(name.replace(/\(.*?\)/g, ''))];
}

/** Known spools of a manufacturer (empty when unknown). */
export function spoolsFor(hersteller: string): SpoolWeight[] {
  const key = brandKey(hersteller);
  if (key === '') return [];
  return SPOOL_WEIGHTS.filter((s) => brandKeys(s.hersteller).includes(key));
}

/** All manufacturers of the list, in alphabetical order. */
export const SPOOL_BRANDS: readonly string[] = [...new Set(SPOOL_WEIGHTS.map((s) => s.hersteller))].sort(
  (a, b) => a.localeCompare(b, 'de'),
);
