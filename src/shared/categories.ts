// Kategorie-Vorlagen: Vorschlagsfelder im Formular und Attribut-Chips auf der Card.
// Freie Attribute und eigene Kategorien sind trotzdem jederzeit erlaubt.

import type { CategoryTemplate, FieldDef } from './schemas';

export const DEFAULT_CATEGORY = 'Sonstiges';
export const FILAMENT_CATEGORY = 'Filament';
export const DEFAULT_UNIT = 'Stk';
export const UNIT_SUGGESTIONS = ['Stk', 'g', 'm', 'ml'] as const;

const GEWINDE = ['M2', 'M2.5', 'M3', 'M4', 'M5', 'M6', 'M8'];
const MATERIAL_METALL = [
  'Edelstahl A2',
  'Edelstahl A4',
  'Stahl verzinkt',
  'Stahl 12.9 schwarz',
  'Messing',
  'Nylon',
];

const f = {
  gewinde: { key: 'gewinde', label: 'Gewinde', kind: 'select', options: GEWINDE },
  laenge_mm: { key: 'laenge_mm', label: 'Länge', kind: 'number', unit: 'mm' },
  material: { key: 'material', label: 'Material', kind: 'select', options: MATERIAL_METALL },
  durchmesser_mm: { key: 'durchmesser_mm', label: 'Durchmesser', kind: 'number', unit: 'mm' },
  innendurchmesser_mm: { key: 'innendurchmesser_mm', label: 'Innendurchmesser', kind: 'number', unit: 'mm' },
  aussendurchmesser_mm: {
    key: 'aussendurchmesser_mm',
    label: 'Außendurchmesser',
    kind: 'number',
    unit: 'mm',
  },
  breite_mm: { key: 'breite_mm', label: 'Breite', kind: 'number', unit: 'mm' },
  hoehe_mm: { key: 'hoehe_mm', label: 'Höhe', kind: 'number', unit: 'mm' },
} satisfies Record<string, FieldDef>;

export const CATEGORY_TEMPLATES: readonly CategoryTemplate[] = [
  {
    name: 'Schrauben',
    item_type: 'part',
    unit: 'Stk',
    estimate: true,
    fields: [
      f.gewinde,
      f.laenge_mm,
      {
        key: 'kopfform',
        label: 'Kopfform',
        kind: 'select',
        options: ['Zylinderkopf', 'Senkkopf', 'Linsenkopf', 'Flachkopf', 'Sechskant'],
      },
      {
        key: 'antrieb',
        label: 'Antrieb',
        kind: 'select',
        options: ['Innensechskant', 'Torx', 'Kreuzschlitz'],
      },
      { key: 'norm', label: 'Norm', kind: 'text' },
      f.material,
    ],
    summary: ['gewinde', 'laenge_mm', 'kopfform', 'material'],
  },
  {
    name: 'Muttern',
    item_type: 'part',
    unit: 'Stk',
    estimate: true,
    fields: [
      f.gewinde,
      {
        key: 'form',
        label: 'Form',
        kind: 'select',
        options: ['Sechskant', 'Stopmutter', 'Vierkant', 'Hutmutter', 'Nutenstein'],
      },
      f.material,
    ],
    summary: ['gewinde', 'form', 'material'],
  },
  {
    name: 'Unterlegscheiben',
    item_type: 'part',
    unit: 'Stk',
    estimate: true,
    fields: [f.gewinde, f.aussendurchmesser_mm, f.material],
    summary: ['gewinde', 'aussendurchmesser_mm', 'material'],
  },
  {
    name: 'Einschmelzgewinde',
    item_type: 'part',
    unit: 'Stk',
    estimate: true,
    fields: [f.gewinde, f.laenge_mm, f.aussendurchmesser_mm, f.material],
    summary: ['gewinde', 'laenge_mm', 'aussendurchmesser_mm'],
  },
  {
    name: 'Magnete',
    item_type: 'part',
    unit: 'Stk',
    fields: [
      { key: 'form', label: 'Form', kind: 'select', options: ['Scheibe', 'Quader', 'Ring', 'Kugel'] },
      f.durchmesser_mm,
      f.hoehe_mm,
      f.laenge_mm,
      f.breite_mm,
      { key: 'guete', label: 'Güte', kind: 'text' },
      { key: 'kraft_kg', label: 'Haftkraft', kind: 'number', unit: 'kg' },
    ],
    summary: ['form', 'durchmesser_mm', 'hoehe_mm', 'guete'],
  },
  {
    name: 'Stellringe',
    item_type: 'part',
    unit: 'Stk',
    fields: [
      f.innendurchmesser_mm,
      f.aussendurchmesser_mm,
      f.breite_mm,
      { key: 'befestigung', label: 'Befestigung', kind: 'text' },
      f.material,
    ],
    summary: ['innendurchmesser_mm', 'breite_mm', 'material'],
  },
  {
    name: 'Spindeln',
    item_type: 'part',
    unit: 'Stk',
    fields: [
      { key: 'gewinde', label: 'Gewinde', kind: 'text' },
      f.durchmesser_mm,
      { key: 'steigung_mm', label: 'Steigung', kind: 'number', unit: 'mm' },
      f.laenge_mm,
      f.material,
      { key: 'mutter', label: 'Mutter', kind: 'text' },
    ],
    summary: ['gewinde', 'laenge_mm', 'material'],
  },
  {
    name: 'Lager',
    item_type: 'part',
    unit: 'Stk',
    fields: [
      { key: 'bezeichnung', label: 'Bezeichnung', kind: 'text' },
      f.innendurchmesser_mm,
      f.aussendurchmesser_mm,
      f.breite_mm,
    ],
    summary: ['bezeichnung', 'innendurchmesser_mm', 'aussendurchmesser_mm', 'breite_mm'],
  },
  {
    name: FILAMENT_CATEGORY,
    item_type: 'filament',
    unit: 'g',
    fields: [
      {
        key: 'material',
        label: 'Material',
        kind: 'select',
        options: ['PLA', 'PETG', 'TPU', 'ABS', 'ASA', 'PA', 'PC'],
      },
      { key: 'hersteller', label: 'Hersteller', kind: 'text' },
      { key: 'farbe_name', label: 'Farbe', kind: 'text' },
      { key: 'farbe_hex', label: 'Farbwert', kind: 'color' },
      { key: 'durchmesser_mm', label: 'Durchmesser', kind: 'number', unit: 'mm', default: 1.75 },
      { key: 'nenngewicht_g', label: 'Nenngewicht (volle Spule)', kind: 'number', unit: 'g', default: 1000 },
      { key: 'leergewicht_g', label: 'Leergewicht Spule', kind: 'number', unit: 'g' },
      { key: 'bruttogewicht_g', label: 'Bruttogewicht (gewogen)', kind: 'number', unit: 'g' },
      { key: 'temp_duese', label: 'Düsentemperatur', kind: 'number', unit: '°C' },
      { key: 'temp_bett', label: 'Betttemperatur', kind: 'number', unit: '°C' },
    ],
    summary: ['material', 'farbe_name', 'hersteller', 'durchmesser_mm'],
  },
  {
    name: DEFAULT_CATEGORY,
    item_type: 'part',
    unit: 'Stk',
    fields: [],
    summary: [],
  },
];

/** Vorlage zu einem Kategorienamen (ohne Beachtung der Groß-/Kleinschreibung). */
export function findTemplate(category: string): CategoryTemplate | undefined {
  const needle = category.trim().toLowerCase();
  return CATEGORY_TEMPLATES.find((t) => t.name.toLowerCase() === needle);
}

/** Vorlage für ein Teil: Filament nutzt immer die Filament-Vorlage, sonst die der Kategorie. */
export function templateForItem(
  itemType: 'part' | 'filament',
  category: string,
): CategoryTemplate | undefined {
  if (itemType === 'filament') return findTemplate(FILAMENT_CATEGORY);
  const template = findTemplate(category);
  return template?.item_type === 'part' ? template : undefined;
}

/** Standard-Einheit für ein neues Teil: Filament immer g, sonst Vorlage oder Stk. */
export function defaultUnit(itemType: 'part' | 'filament', category: string): string {
  if (itemType === 'filament') return 'g';
  const template = findTemplate(category);
  return template && template.item_type === 'part' ? template.unit : DEFAULT_UNIT;
}
