// Filament-Katalog für die Auswahl im Auftragsformular: Eigenschaften, Dichte, typischer Preis.
// Preise aus der Inventar-App haben Vorrang; die typischen Preise sind nur der Ersatz.
// Nur ES-Standardbibliothek.

export interface MaterialInfo {
  /** Wie in der Inventar-App (`attributes.material`). */
  key: string;
  name: string;
  /** Weitere Schreibweisen desselben Materials, z. B. „PAHT-CF“ für PA-CF. */
  aliases?: string[];
  /** Gehört zur Grundauswahl, die das Formular ohne Inventar-App zeigt. */
  basic: boolean;
  summary: string;
  pros: string[];
  cons: string[];
  /** g/cm³ */
  density: number;
  /** Ersatzpreis in €/kg, wenn das Inventar keinen Preis kennt. */
  typicalEurPerKg: number;
}

// Reihenfolge = Reihenfolge der Buttons im Formular; Faserverstärkte und Mischungen direkt hinter ihrer Basis.
export const MATERIALS: MaterialInfo[] = [
  {
    key: 'PLA',
    name: 'PLA',
    basic: true,
    summary: 'Der Standard für Deko, Prototypen und Teile für drinnen.',
    pros: ['Einfach und präzise zu drucken', 'Viele Farben, günstig', 'Riecht kaum'],
    cons: ['Wird ab ca. 55 °C weich (Auto, Sonne)', 'Eher spröde', 'Nicht für draußen'],
    density: 1.24,
    typicalEurPerKg: 20,
  },
  {
    key: 'PLA-CF',
    name: 'PLA-CF',
    basic: false,
    summary: 'PLA mit Carbonfasern – steif, maßhaltig und mit edler matter Oberfläche.',
    pros: ['Sehr steif und formstabil', 'Matte, technische Optik', 'Druckt fast so einfach wie PLA'],
    cons: ['Spröder als normales PLA', 'Wird wie PLA ab ca. 55 °C weich', 'Braucht eine gehärtete Düse'],
    density: 1.22,
    typicalEurPerKg: 35,
  },
  {
    key: 'PETG',
    name: 'PETG',
    basic: true,
    summary: 'Zäh und robust – gut für Funktionsteile und Halterungen.',
    pros: ['Schlagfest, biegt statt zu brechen', 'Hält bis ca. 75 °C', 'Wasser- und chemikalienbeständig'],
    cons: ['Zieht leicht Fäden', 'Oberfläche weniger fein als PLA'],
    density: 1.27,
    typicalEurPerKg: 22,
  },
  {
    key: 'PETG-CF',
    name: 'PETG-CF',
    basic: false,
    summary: 'PETG mit Carbonfasern – steife Funktionsteile mit matter Oberfläche.',
    pros: ['Steifer als PETG, kaum Fäden', 'Hält bis ca. 75 °C', 'Matte, technische Optik'],
    cons: ['Weniger zäh als normales PETG', 'Braucht eine gehärtete Düse', 'Teurer'],
    density: 1.25,
    typicalEurPerKg: 38,
  },
  {
    key: 'PCTG',
    name: 'PCTG',
    basic: false,
    summary: 'Verwandt mit PETG (kein PC), aber zäher – für robuste und auch klare, transparente Teile.',
    pros: [
      'Schlagzäher als PETG',
      'Glänzend, transparente Farben sehr klar',
      'Wenig Verzug, einfach zu drucken',
    ],
    cons: ['Hält nur bis ca. 70 °C', 'Zieht leicht Fäden', 'Teurer als PETG'],
    density: 1.23,
    typicalEurPerKg: 30,
  },
  {
    key: 'TPU',
    name: 'TPU (flexibel)',
    basic: true,
    summary: 'Gummiartig – für Puffer, Dichtungen, Griffe und Hüllen.',
    pros: ['Flexibel und dämpfend', 'Sehr abriebfest', 'Rutschfest'],
    cons: ['Druckt langsam', 'Feine Details schwierig', 'Teurer'],
    density: 1.21,
    typicalEurPerKg: 30,
  },
  {
    key: 'ASA',
    name: 'ASA',
    basic: true,
    summary: 'Wetterfest – die Wahl für Teile, die draußen bleiben.',
    pros: ['UV- und wetterbeständig', 'Hält bis ca. 95 °C', 'Matte, schöne Oberfläche'],
    cons: ['Verzieht sich bei großen Teilen', 'Dämpfe beim Drucken', 'Teurer'],
    density: 1.07,
    typicalEurPerKg: 28,
  },
  {
    key: 'ASA-CF',
    name: 'ASA-CF',
    basic: false,
    summary: 'ASA mit Carbonfasern – wetterfest und besonders steif, für Teile im Freien.',
    pros: ['UV- und wetterbeständig', 'Sehr steif, verzieht weniger als ASA', 'Matte, technische Optik'],
    cons: ['Braucht eine gehärtete Düse', 'Dämpfe beim Drucken', 'Teuer'],
    density: 1.12,
    typicalEurPerKg: 45,
  },
  {
    key: 'ABS',
    name: 'ABS',
    basic: true,
    summary: 'Hitzebeständig und gut nachzubearbeiten.',
    pros: ['Hält bis ca. 95 °C', 'Lässt sich schleifen und kleben', 'Zäh'],
    cons: ['Verzieht sich leicht', 'Riecht beim Drucken', 'Nicht UV-beständig'],
    density: 1.04,
    typicalEurPerKg: 22,
  },
  {
    key: 'PC',
    name: 'PC',
    basic: true,
    summary: 'Sehr fest und hitzebeständig – für technische Teile.',
    pros: ['Hält bis ca. 110 °C', 'Sehr schlagzäh', 'Formstabil'],
    cons: ['Braucht hohe Temperaturen', 'Verzieht stark', 'Teuer'],
    density: 1.2,
    typicalEurPerKg: 40,
  },
  {
    key: 'PC-ABS',
    name: 'PC-ABS',
    basic: false,
    summary: 'Mischung aus PC und ABS – zäh und hitzebeständig, leichter zu drucken als reines PC.',
    pros: ['Hält bis ca. 100 °C', 'Sehr schlagzäh', 'Weniger Verzug als PC'],
    cons: ['Braucht hohe Temperaturen', 'Riecht beim Drucken', 'Nicht UV-beständig'],
    density: 1.12,
    typicalEurPerKg: 35,
  },
  {
    key: 'PA',
    name: 'PA (Nylon)',
    basic: true,
    summary: 'Für stark beanspruchte Teile wie Zahnräder und Scharniere.',
    pros: ['Sehr zäh und verschleißfest', 'Gleitet gut', 'Hält hohe Last aus'],
    cons: ['Zieht Feuchtigkeit, muss trocken sein', 'Schwierig zu drucken', 'Teuer'],
    density: 1.14,
    typicalEurPerKg: 50,
  },
  {
    key: 'PA-CF',
    name: 'PA-CF (Nylon mit Carbon)',
    aliases: ['PAHT-CF', 'PA6-CF', 'PA12-CF'],
    basic: false,
    summary: 'Nylon mit Carbonfasern – für hoch belastete, steife Teile, auch bei Wärme.',
    pros: ['Sehr fest und steif', 'Hält deutlich mehr Hitze aus als PETG oder ABS', 'Verschleißfest'],
    cons: ['Muss trocken gelagert und gedruckt werden', 'Braucht eine gehärtete Düse', 'Teuer'],
    density: 1.15,
    typicalEurPerKg: 70,
  },
  {
    key: 'PPA-CF',
    name: 'PPA-CF',
    basic: false,
    summary:
      'Hochleistungs-Nylon mit Carbonfasern – für Teile, die Hitze und Last zugleich aushalten müssen.',
    pros: [
      'Hält sehr hohe Temperaturen aus',
      'Extrem steif und fest',
      'Nimmt weniger Feuchtigkeit auf als Nylon',
    ],
    cons: [
      'Nur mit gehärteter Düse und beheiztem Bauraum',
      'Muss vor dem Druck getrocknet werden',
      'Sehr teuer',
    ],
    density: 1.25,
    typicalEurPerKg: 90,
  },
];

/** Vergleichsform eines Materialnamens: klein, Leerzeichen/Unterstriche/Bindestriche als „-“ („PC ABS“ = „pc-abs“). */
export function materialKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '-');
}

// Alle Namen (Schlüssel und Aliasse), längste zuerst: „pc-abs“ wird vor „pc“ geprüft.
const NAMES = MATERIALS.flatMap((info) =>
  [info.key, ...(info.aliases ?? [])].map((name) => ({ name: materialKey(name), info })),
).sort((a, b) => b.name.length - a.name.length);

/**
 * Katalogeintrag zu einem Materialnamen, sonst `undefined`. Genau ein Katalogname oder eine Variante davon: Der
 * Name beginnt mit dem Katalognamen, und danach folgt kein Buchstabe („PLA+“, „PETG-HF“, „PETG Matte“ → Basis).
 * So wird „PCTG“ nicht zu PC; eigenständige Materialien wie „PC-ABS“ oder „ASA-CF“ stehen selbst im Katalog.
 */
export function findMaterial(name: string | null | undefined): MaterialInfo | undefined {
  if (!name) return undefined;
  const key = materialKey(name);
  if (!key) return undefined;
  return NAMES.find(
    (n) => key === n.name || (key.startsWith(n.name) && !/\p{L}/u.test(key.charAt(n.name.length))),
  )?.info;
}

/** Ist der Name genau dieses Material (Schlüssel oder Alias) und keine Variante wie „PETG Matte“? */
export function isBaseName(name: string, info: MaterialInfo): boolean {
  const key = materialKey(name);
  return [info.key, ...(info.aliases ?? [])].some((n) => materialKey(n) === key);
}

// Zusätzliche Vorteile einer Variante, erkannt am Namenszusatz hinter dem Grundmaterial.
const VARIANT_PROS: { pattern: RegExp; pro: string }[] = [
  { pattern: /\bmatte?\b/i, pro: 'Matte Farbe, glänzt nicht' },
  { pattern: /\bsilk\b/i, pro: 'Seidig glänzende Farbe' },
  { pattern: /\bhf\b|high[\s-]?flow/i, pro: 'Für schnelles Drucken optimiert' },
];

/** Vorteile, die eine Variante zusätzlich zum Grundmaterial hat: „PETG Matte“ → matte Farbe. */
export function variantPros(name: string, info: MaterialInfo): string[] {
  if (isBaseName(name, info)) return [];
  const suffix = name.trim().slice(info.key.length);
  return VARIANT_PROS.filter((v) => v.pattern.test(suffix)).map((v) => v.pro);
}

/** Dichte für Materialien außerhalb des Katalogs (z. B. PEEK); die meisten Filamente liegen bei 1,0–1,3 g/cm³. */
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
