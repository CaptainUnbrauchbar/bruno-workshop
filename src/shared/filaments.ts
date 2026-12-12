// Filament-Katalog für die Auswahl im Auftragsformular: Eigenschaften, Dichte, typischer Preis.
// Preise aus der Inventar-App haben Vorrang; die typischen Preise sind nur der Ersatz.
// Nur ES-Standardbibliothek.

export interface MaterialInfo {
  /** Wie in der Inventar-App (`attributes.material`). */
  key: string;
  name: string;
  summary: string;
  pros: string[];
  cons: string[];
  /** g/cm³ */
  density: number;
  /** Ersatzpreis in €/kg, wenn das Inventar keinen Preis kennt. */
  typicalEurPerKg: number;
}

export const MATERIALS: MaterialInfo[] = [
  {
    key: 'PLA',
    name: 'PLA',
    summary: 'Der Standard für Deko, Prototypen und Teile für drinnen.',
    pros: ['Einfach und präzise zu drucken', 'Viele Farben, günstig', 'Riecht kaum'],
    cons: ['Wird ab ca. 55 °C weich (Auto, Sonne)', 'Eher spröde', 'Nicht für draußen'],
    density: 1.24,
    typicalEurPerKg: 20,
  },
  {
    key: 'PETG',
    name: 'PETG',
    summary: 'Zäh und robust – gut für Funktionsteile und Halterungen.',
    pros: ['Schlagfest, biegt statt zu brechen', 'Hält bis ca. 75 °C', 'Wasser- und chemikalienbeständig'],
    cons: ['Zieht leicht Fäden', 'Oberfläche weniger fein als PLA'],
    density: 1.27,
    typicalEurPerKg: 22,
  },
  {
    key: 'TPU',
    name: 'TPU (flexibel)',
    summary: 'Gummiartig – für Puffer, Dichtungen, Griffe und Hüllen.',
    pros: ['Flexibel und dämpfend', 'Sehr abriebfest', 'Rutschfest'],
    cons: ['Druckt langsam', 'Feine Details schwierig', 'Teurer'],
    density: 1.21,
    typicalEurPerKg: 30,
  },
  {
    key: 'ASA',
    name: 'ASA',
    summary: 'Wetterfest – die Wahl für Teile, die draußen bleiben.',
    pros: ['UV- und wetterbeständig', 'Hält bis ca. 95 °C', 'Matte, schöne Oberfläche'],
    cons: ['Verzieht sich bei großen Teilen', 'Dämpfe beim Drucken', 'Teurer'],
    density: 1.07,
    typicalEurPerKg: 28,
  },
  {
    key: 'ABS',
    name: 'ABS',
    summary: 'Hitzebeständig und gut nachzubearbeiten.',
    pros: ['Hält bis ca. 95 °C', 'Lässt sich schleifen und kleben', 'Zäh'],
    cons: ['Verzieht sich leicht', 'Riecht beim Drucken', 'Nicht UV-beständig'],
    density: 1.04,
    typicalEurPerKg: 22,
  },
  {
    key: 'PA',
    name: 'PA (Nylon)',
    summary: 'Für stark beanspruchte Teile wie Zahnräder und Scharniere.',
    pros: ['Sehr zäh und verschleißfest', 'Gleitet gut', 'Hält hohe Last aus'],
    cons: ['Zieht Feuchtigkeit, muss trocken sein', 'Schwierig zu drucken', 'Teuer'],
    density: 1.14,
    typicalEurPerKg: 50,
  },
  {
    key: 'PC',
    name: 'PC',
    summary: 'Sehr fest und hitzebeständig – für technische Teile.',
    pros: ['Hält bis ca. 110 °C', 'Sehr schlagzäh', 'Formstabil'],
    cons: ['Braucht hohe Temperaturen', 'Verzieht stark', 'Teuer'],
    density: 1.2,
    typicalEurPerKg: 40,
  },
];

const BY_KEY = new Map(MATERIALS.map((m) => [m.key.toLowerCase(), m]));

/** Katalogeintrag zu einem Materialnamen ("petg", "PETG-HF" → PETG); `undefined`, wenn unbekannt. */
export function findMaterial(name: string | null | undefined): MaterialInfo | undefined {
  if (!name) return undefined;
  const key = name.trim().toLowerCase();
  if (BY_KEY.has(key)) return BY_KEY.get(key);
  // Varianten wie "PLA+", "PETG-HF", "PLA Silk" dem Grundmaterial zuordnen (längster Treffer zuerst).
  return [...MATERIALS]
    .sort((a, b) => b.key.length - a.key.length)
    .find((m) => key.startsWith(m.key.toLowerCase()));
}

/** Dichte für Materialien außerhalb des Katalogs (z. B. PPA-CF); die meisten Filamente liegen bei 1,0–1,3 g/cm³. */
export const DEFAULT_DENSITY = 1.25;

/** Dichte in g/cm³ zu einem Materialnamen, sonst `DEFAULT_DENSITY`. */
export function densityOf(name: string | null | undefined): number {
  return findMaterial(name)?.density ?? DEFAULT_DENSITY;
}

/**
 * Gedruckt wird nicht massiv: Wände plus 15–20 % Füllung ergeben grob 30–60 % des massiven Gewichts.
 * Bewusst als Spanne, weil Füllung, Wandstärke und Form stark streuen.
 */
export const FILL_FACTOR_RANGE: readonly [number, number] = [0.3, 0.6];

export interface Range {
  min: number;
  max: number;
}

/** Geschätztes Druckgewicht in g für ein Volumen (massiv, cm³). */
export function estimateGrams(volumeCm3: number, density: number): Range {
  const solid = volumeCm3 * density;
  return { min: solid * FILL_FACTOR_RANGE[0], max: solid * FILL_FACTOR_RANGE[1] };
}

export function estimateCost(grams: Range, eurPerKg: number): Range {
  return { min: (grams.min * eurPerKg) / 1000, max: (grams.max * eurPerKg) / 1000 };
}

/** Kosten in € für verbrauchte Gramm (auf Cent). */
export function filamentCost(grams: number, eurPerKg: number): number {
  return Math.round(((grams * eurPerKg) / 1000) * 100) / 100;
}

/** Preis je kg aus Spulenpreis und Nenngewicht (wie `pricePerKg` in der Inventar-App), auf Cent. */
export function spoolPricePerKg(price: number | null, nenngewichtG: number | null): number | null {
  if (price === null || nenngewichtG === null || !(nenngewichtG > 0) || !(price >= 0)) return null;
  return Math.round((price / nenngewichtG) * 1000 * 100) / 100;
}

const euro = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

/** 2.3 → "2,30 €". */
export function formatEuro(value: number): string {
  return euro.format(value);
}

/** Spanne in €: "0,28–0,55 €" bzw. "0,40 €", wenn beide gleich gerundet sind. */
export function formatEuroRange(range: Range): string {
  const min = euro.format(range.min);
  const max = euro.format(range.max);
  return min === max ? min : `${min.replace(/\s*€$/, '')}–${max}`;
}

/** Spanne in g: "12–24 g". */
export function formatGramRange(range: Range): string {
  const min = Math.max(1, Math.round(range.min));
  const max = Math.max(1, Math.round(range.max));
  return min === max ? `${min} g` : `${min}–${max} g`;
}
