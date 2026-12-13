// Einstellungen für deine eigene Instanz des Inventars (siehe README, Abschnitt „Anpassen“).
// Nach einer Änderung neu bauen bzw. deployen; `npm run dev` startet von selbst neu.
// Eigene Werte, die nicht ins Repo sollen, gehören in app.config.local.json (z. B. {"language": "de"}).
import type { AppConfig } from './scripts/app-config.ts';

const config: AppConfig = {
  /**
   * Standardsprache: 'en' (English) oder 'de' (Deutsch). Gilt vor der Anmeldung, für Konten ohne eigene Wahl und
   * für Skripte und KI-Agenten. Jedes Konto kann die Sprache unter Mehr › Konto umstellen.
   */
  language: 'en',

  // Eigene Namen. Fehlen sie, gelten die Namen der jeweiligen Sprache („Workshop Inventory“ / „Werkstatt-Inventar“).
  // appName: 'Toms Werkstatt', // Browser-Tab, Kopfzeile, Anmeldung, Installationsdialog
  // shortName: 'Werkstatt', // unter dem App-Icon auf dem Homescreen (am besten höchstens ca. 12 Zeichen)
  // inventoryTitle: 'Lager', // Überschrift der Inventarliste (Startseite)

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
