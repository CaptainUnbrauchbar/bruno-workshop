// Zahlen- und Textformatierung für UI und Suche (deutsches Format).

const numberFormat = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });

/** 1234.5 → "1.234,5" (höchstens 2 Nachkommastellen). */
export function formatNumber(value: number): string {
  return numberFormat.format(value);
}

/**
 * Liest eine Zahl aus Benutzereingaben. Akzeptiert Komma und Punkt als Dezimaltrennzeichen sowie
 * Tausenderpunkte im deutschen Format ("1.234,5"). Liefert `null`, wenn keine gültige Zahl vorliegt.
 */
export function parseNumber(input: string): number | null {
  let s = input.trim().replace(/\s/g, '');
  if (s === '') return null;
  if (s.includes(',')) {
    // Deutsches Format: Punkte sind Tausendertrenner, Komma ist Dezimaltrenner.
    s = s.replace(/\./g, '').replace(',', '.');
  }
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** "180 Stk", "930 g", "1,5 m". */
export function formatQuantity(item: { quantity: number; unit: string }): string {
  return `${formatNumber(item.quantity)} ${item.unit}`;
}

/**
 * Vereinheitlicht Text für die Suche: Kleinbuchstaben, "×" → "x", Dezimalkomma zwischen Ziffern → Punkt
 * (damit "1,75" den Attributwert 1.75 findet), Leerzeichen zusammengefasst.
 */
export function normalizeSearch(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/×/g, 'x')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Zerlegt eine Suchanfrage in Wörter; jedes Wort muss im Treffer vorkommen. */
export function tokenizeSearch(query: string): string[] {
  const normalized = normalizeSearch(query);
  return normalized === '' ? [] : normalized.split(' ');
}
