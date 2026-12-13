// Einstellungen für deine eigene Instanz des Werkstatt-Inventars (siehe README, Abschnitt „Anpassen“).
// Nach einer Änderung neu bauen bzw. deployen (`npm run deploy`); `npm run dev` startet von selbst neu.
import type { AppConfig } from './scripts/accent.ts';

const config: AppConfig = {
  /**
   * Akzentfarbe für Buttons, Auswahl, Symbole und das App-Icon – ein Farbname aus der Tailwind-Palette
   * (Vorschau: https://tailwindcss.com/docs/colors):
   *
   *   red, orange, amber (Standard, Gelb), yellow, lime, green, emerald, teal, cyan, sky, blue, indigo,
   *   violet, purple, fuchsia, pink, rose
   *
   * Damit auch das App-Icon die neue Farbe bekommt, danach einmal `npm run pwa-assets` ausführen.
   */
  accentColor: 'amber',
};

export default config;
