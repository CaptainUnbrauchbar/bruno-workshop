// Test data of the inventory: for the unit tests of the shared logic and of the client logic (without the API).

import { buildCategoryIndex } from '../../../src/shared/inventory/categories';
import type { CategoryTemplate, Item, Location } from '../../../src/shared/inventory/schemas';

export function makeItem(overrides: Partial<Item> & Pick<Item, 'id' | 'name'>): Item {
  return {
    code: `${overrides.item_type === 'filament' ? 'F' : 'T'}${String(overrides.id).padStart(3, '0')}`,
    item_type: 'part',
    category: 'Sonstiges',
    location_id: null,
    quantity: 0,
    min_quantity: null,
    stock_level: null,
    unit: 'Stk',
    price: null,
    image_key: null,
    notes: null,
    attributes: {},
    weighed_at: null,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    location_path: null,
    is_low: false,
    filament_id: null,
    slicer_preset: null,
    ...overrides,
  };
}

export function makeLocation(overrides: Partial<Location> & Pick<Location, 'id' | 'name'>): Location {
  return {
    code: `O${String(overrides.id).padStart(3, '0')}`,
    parent_id: null,
    notes: null,
    created_at: '2026-12-01T10:00:00Z',
    path: overrides.name,
    depth: 0,
    item_count: 0,
    child_count: 0,
    ...overrides,
  };
}

/**
 * The starter categories as migrations/0005_inventory.sql and migrations/0009_inventory_tools.sql create them
 * (test/api/inventory/categories.test.ts checks that both agree).
 */
export const CATEGORIES: CategoryTemplate[] = [
  {
    name: 'Schrauben',
    item_type: 'part',
    unit: 'Stk',
    estimate: true,
    fields: [
      {
        key: 'gewinde',
        label: 'Gewinde',
        kind: 'select',
        options: ['M2', 'M2.5', 'M3', 'M4', 'M5', 'M6', 'M8'],
      },
      {
        key: 'laenge_mm',
        label: 'Länge',
        kind: 'number',
        unit: 'mm',
      },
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
      {
        key: 'norm',
        label: 'Norm',
        kind: 'text',
      },
      {
        key: 'material',
        label: 'Material',
        kind: 'select',
        options: ['Edelstahl A2', 'Edelstahl A4', 'Stahl verzinkt', 'Stahl 12.9 schwarz', 'Messing', 'Nylon'],
      },
    ],
    summary: ['gewinde', 'laenge_mm', 'kopfform', 'material'],
  },
  {
    name: 'Muttern',
    item_type: 'part',
    unit: 'Stk',
    estimate: true,
    fields: [
      {
        key: 'gewinde',
        label: 'Gewinde',
        kind: 'select',
        options: ['M2', 'M2.5', 'M3', 'M4', 'M5', 'M6', 'M8'],
      },
      {
        key: 'form',
        label: 'Form',
        kind: 'select',
        options: ['Sechskant', 'Stopmutter', 'Vierkant', 'Hutmutter', 'Nutenstein'],
      },
      {
        key: 'material',
        label: 'Material',
        kind: 'select',
        options: ['Edelstahl A2', 'Edelstahl A4', 'Stahl verzinkt', 'Stahl 12.9 schwarz', 'Messing', 'Nylon'],
      },
    ],
    summary: ['gewinde', 'form', 'material'],
  },
  {
    name: 'Unterlegscheiben',
    item_type: 'part',
    unit: 'Stk',
    estimate: true,
    fields: [
      {
        key: 'gewinde',
        label: 'Gewinde',
        kind: 'select',
        options: ['M2', 'M2.5', 'M3', 'M4', 'M5', 'M6', 'M8'],
      },
      {
        key: 'aussendurchmesser_mm',
        label: 'Außendurchmesser',
        kind: 'number',
        unit: 'mm',
      },
      {
        key: 'material',
        label: 'Material',
        kind: 'select',
        options: ['Edelstahl A2', 'Edelstahl A4', 'Stahl verzinkt', 'Stahl 12.9 schwarz', 'Messing', 'Nylon'],
      },
    ],
    summary: ['gewinde', 'aussendurchmesser_mm', 'material'],
  },
  {
    name: 'Einschmelzgewinde',
    item_type: 'part',
    unit: 'Stk',
    estimate: true,
    fields: [
      {
        key: 'gewinde',
        label: 'Gewinde',
        kind: 'select',
        options: ['M2', 'M2.5', 'M3', 'M4', 'M5', 'M6', 'M8'],
      },
      {
        key: 'laenge_mm',
        label: 'Länge',
        kind: 'number',
        unit: 'mm',
      },
      {
        key: 'aussendurchmesser_mm',
        label: 'Außendurchmesser',
        kind: 'number',
        unit: 'mm',
      },
      {
        key: 'material',
        label: 'Material',
        kind: 'select',
        options: ['Edelstahl A2', 'Edelstahl A4', 'Stahl verzinkt', 'Stahl 12.9 schwarz', 'Messing', 'Nylon'],
      },
    ],
    summary: ['gewinde', 'laenge_mm', 'aussendurchmesser_mm'],
  },
  {
    name: 'Magnete',
    item_type: 'part',
    unit: 'Stk',
    estimate: false,
    fields: [
      {
        key: 'form',
        label: 'Form',
        kind: 'select',
        options: ['Scheibe', 'Quader', 'Ring', 'Kugel'],
      },
      {
        key: 'durchmesser_mm',
        label: 'Durchmesser',
        kind: 'number',
        unit: 'mm',
      },
      {
        key: 'hoehe_mm',
        label: 'Höhe',
        kind: 'number',
        unit: 'mm',
      },
      {
        key: 'laenge_mm',
        label: 'Länge',
        kind: 'number',
        unit: 'mm',
      },
      {
        key: 'breite_mm',
        label: 'Breite',
        kind: 'number',
        unit: 'mm',
      },
      {
        key: 'guete',
        label: 'Güte',
        kind: 'text',
      },
      {
        key: 'kraft_kg',
        label: 'Haftkraft',
        kind: 'number',
        unit: 'kg',
      },
    ],
    summary: ['form', 'durchmesser_mm', 'hoehe_mm', 'guete'],
  },
  {
    name: 'Stellringe',
    item_type: 'part',
    unit: 'Stk',
    estimate: false,
    fields: [
      {
        key: 'innendurchmesser_mm',
        label: 'Innendurchmesser',
        kind: 'number',
        unit: 'mm',
      },
      {
        key: 'aussendurchmesser_mm',
        label: 'Außendurchmesser',
        kind: 'number',
        unit: 'mm',
      },
      {
        key: 'breite_mm',
        label: 'Breite',
        kind: 'number',
        unit: 'mm',
      },
      {
        key: 'befestigung',
        label: 'Befestigung',
        kind: 'text',
      },
      {
        key: 'material',
        label: 'Material',
        kind: 'select',
        options: ['Edelstahl A2', 'Edelstahl A4', 'Stahl verzinkt', 'Stahl 12.9 schwarz', 'Messing', 'Nylon'],
      },
    ],
    summary: ['innendurchmesser_mm', 'breite_mm', 'material'],
  },
  {
    name: 'Spindeln',
    item_type: 'part',
    unit: 'Stk',
    estimate: false,
    fields: [
      {
        key: 'gewinde',
        label: 'Gewinde',
        kind: 'text',
      },
      {
        key: 'durchmesser_mm',
        label: 'Durchmesser',
        kind: 'number',
        unit: 'mm',
      },
      {
        key: 'steigung_mm',
        label: 'Steigung',
        kind: 'number',
        unit: 'mm',
      },
      {
        key: 'laenge_mm',
        label: 'Länge',
        kind: 'number',
        unit: 'mm',
      },
      {
        key: 'material',
        label: 'Material',
        kind: 'select',
        options: ['Edelstahl A2', 'Edelstahl A4', 'Stahl verzinkt', 'Stahl 12.9 schwarz', 'Messing', 'Nylon'],
      },
      {
        key: 'mutter',
        label: 'Mutter',
        kind: 'text',
      },
    ],
    summary: ['gewinde', 'laenge_mm', 'material'],
  },
  {
    name: 'Lager',
    item_type: 'part',
    unit: 'Stk',
    estimate: false,
    fields: [
      {
        key: 'bezeichnung',
        label: 'Bezeichnung',
        kind: 'text',
      },
      {
        key: 'innendurchmesser_mm',
        label: 'Innendurchmesser',
        kind: 'number',
        unit: 'mm',
      },
      {
        key: 'aussendurchmesser_mm',
        label: 'Außendurchmesser',
        kind: 'number',
        unit: 'mm',
      },
      {
        key: 'breite_mm',
        label: 'Breite',
        kind: 'number',
        unit: 'mm',
      },
    ],
    summary: ['bezeichnung', 'innendurchmesser_mm', 'aussendurchmesser_mm', 'breite_mm'],
  },
  {
    name: 'Filament',
    item_type: 'filament',
    unit: 'g',
    estimate: false,
    fields: [
      {
        key: 'material',
        label: 'Material',
        kind: 'select',
        options: ['PLA', 'PLA Matte', 'PETG', 'PETG Matte', 'TPU', 'ABS', 'ASA', 'PA', 'PC'],
      },
      {
        key: 'zusatz',
        label: 'Zusatz',
        kind: 'text',
      },
      {
        key: 'hersteller',
        label: 'Hersteller',
        kind: 'text',
      },
      {
        key: 'farbe_name',
        label: 'Farbe',
        kind: 'text',
      },
      {
        key: 'farbe_hex',
        label: 'Farbwert',
        kind: 'color',
      },
      {
        key: 'durchmesser_mm',
        label: 'Durchmesser',
        kind: 'number',
        unit: 'mm',
        default: 1.75,
      },
      {
        key: 'temp_duese',
        label: 'Düsentemperatur',
        kind: 'range',
        unit: '°C',
      },
      {
        key: 'temp_bett',
        label: 'Betttemperatur',
        kind: 'range',
        unit: '°C',
      },
    ],
    summary: ['material', 'farbe_name', 'hersteller', 'durchmesser_mm'],
  },
  {
    name: 'Sonstiges',
    item_type: 'part',
    unit: 'Stk',
    estimate: false,
    fields: [],
    summary: [],
  },
  {
    name: 'Werkzeug',
    item_type: 'tool',
    unit: 'Stk',
    estimate: false,
    fields: [
      { key: 'hersteller', label: 'Hersteller', kind: 'text' },
      { key: 'modell', label: 'Modell', kind: 'text' },
      { key: 'groesse', label: 'Größe', kind: 'text' },
      { key: 'zustand', label: 'Zustand', kind: 'select', options: ['Neu', 'Gut', 'Gebraucht', 'Defekt'] },
      { key: 'seriennummer', label: 'Seriennummer', kind: 'text' },
    ],
    summary: ['hersteller', 'modell', 'groesse', 'zustand'],
  },
  {
    name: 'Handwerkzeug',
    item_type: 'tool',
    unit: 'Stk',
    estimate: false,
    fields: [
      {
        key: 'art',
        label: 'Art',
        kind: 'select',
        options: [
          'Schraubenschlüssel',
          'Schraubendreher',
          'Zange',
          'Inbus / Torx',
          'Messer / Schere',
          'Hammer',
          'Feile / Säge',
        ],
      },
      { key: 'groesse', label: 'Größe / Schlüsselweite', kind: 'text' },
      {
        key: 'antrieb',
        label: 'Antrieb',
        kind: 'select',
        options: ['Sechskant', 'Innensechskant', 'Torx', 'Kreuzschlitz', 'Schlitz', '1/4"', '3/8"', '1/2"'],
      },
      { key: 'hersteller', label: 'Hersteller', kind: 'text' },
      { key: 'zustand', label: 'Zustand', kind: 'select', options: ['Neu', 'Gut', 'Gebraucht', 'Defekt'] },
    ],
    summary: ['art', 'groesse', 'hersteller', 'zustand'],
  },
  {
    name: 'Messwerkzeug',
    item_type: 'tool',
    unit: 'Stk',
    estimate: false,
    fields: [
      {
        key: 'art',
        label: 'Art',
        kind: 'select',
        options: [
          'Multimeter',
          'Messschieber',
          'Bügelmessschraube',
          'Oszilloskop',
          'Thermometer',
          'Waage',
          'Maßband / Lineal',
          'Wasserwaage',
        ],
      },
      { key: 'hersteller', label: 'Hersteller', kind: 'text' },
      { key: 'modell', label: 'Modell', kind: 'text' },
      { key: 'messbereich', label: 'Messbereich', kind: 'text' },
      { key: 'genauigkeit', label: 'Genauigkeit', kind: 'text' },
      {
        key: 'stromversorgung',
        label: 'Stromversorgung',
        kind: 'select',
        options: ['Keine', 'Batterie', 'Akku', 'USB', 'Netzteil'],
      },
      { key: 'zustand', label: 'Zustand', kind: 'select', options: ['Neu', 'Gut', 'Gebraucht', 'Defekt'] },
    ],
    summary: ['art', 'hersteller', 'modell', 'messbereich'],
  },
  {
    name: 'Elektrowerkzeug',
    item_type: 'tool',
    unit: 'Stk',
    estimate: false,
    fields: [
      {
        key: 'art',
        label: 'Art',
        kind: 'select',
        options: [
          'Akkuschrauber',
          'Bohrmaschine',
          'Lötkolben / Lötstation',
          'Heißluft',
          'Dremel / Multitool',
          'Schleifer',
          'Säge',
          'Heißklebepistole',
        ],
      },
      { key: 'hersteller', label: 'Hersteller', kind: 'text' },
      { key: 'modell', label: 'Modell', kind: 'text' },
      {
        key: 'stromversorgung',
        label: 'Stromversorgung',
        kind: 'select',
        options: ['230 V Netz', 'Akku 12 V', 'Akku 18 V', 'USB-C', 'Gas'],
      },
      { key: 'leistung_w', label: 'Leistung', kind: 'number', unit: 'W' },
      { key: 'zustand', label: 'Zustand', kind: 'select', options: ['Neu', 'Gut', 'Gebraucht', 'Defekt'] },
    ],
    summary: ['art', 'hersteller', 'modell', 'stromversorgung'],
  },
];

export const categoryIndex = buildCategoryIndex(CATEGORIES, 'de');
