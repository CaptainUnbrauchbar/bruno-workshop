/** Verbindet CSS-Klassen und lässt leere/falsche Werte weg. */
export function cn(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ');
}
