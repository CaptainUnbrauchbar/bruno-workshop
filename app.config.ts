// Einstellungen für deine eigene Instanz der Druckwarteschlange (siehe README, Abschnitt „Anpassen“).
// Nach einer Änderung neu bauen bzw. deployen; `npm run dev` startet von selbst neu.
// Eigene Werte, die nicht ins Repo sollen, gehören in app.config.local.json (z. B. {"shortName": "Mein Drucker"}).
import type { AppConfig } from './scripts/app-config.ts';

const config: AppConfig = {
  /** Name der App: Browser-Tab, Kopfzeile, Anmeldung, Installationsdialog. */
  appName: 'Druckwarteschlange',

  /** Kurzer Name unter dem App-Icon auf dem Homescreen (am besten höchstens ca. 12 Zeichen). */
  shortName: 'Drucken',

  /** Überschrift der Warteschlange, die der Admin sieht. */
  queueTitle: 'Warteschlange',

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
