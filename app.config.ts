// Settings for your own instance of the Print Queue (see README, section “Configure”).
// Build or deploy again after a change; `npm run dev` restarts by itself.
// Own values that should not go into the repo belong in app.config.local.json (e.g. {"language": "de"}).
import type { AppConfig } from './scripts/app-config.ts';

const config: AppConfig = {
  /**
   * Default language: before sign-in, for everyone who chooses nothing else in their account, and for messages
   * to scripts and agents. Everybody can switch under More › Account › Language.
   *
   *   'en' (English, default) or 'de' (Deutsch)
   */
  language: 'en',

  // Names: left out, they follow the language (“Print Queue” or “Druckwarteschlange”). Set, they apply as they
  // are, the same in every language.
  //
  // /** Name of the app: browser tab, header, sign-in, install dialog. */
  // appName: 'Print Queue',
  //
  // /** Short name under the app icon on the home screen (ideally about 12 characters at most). */
  // shortName: 'Print',
  //
  // /** Heading of the queue the admin sees. */
  // queueTitle: 'Queue',
  //
  // /** Heading of the inventory list (admin section). */
  // inventoryTitle: 'Inventory',
  //
  // /** Name of the admin in texts that mention them (job form: “… Alex picks a suitable material”). Left out: “the admin”. */
  // adminName: 'Alex',
  //
  // /** Sign-in page: heading beside the logo (left out: the app name), the large line under it (left out: the
  //  *  tagline of the language) and a small extra line (left out: none). Up to 160 characters each. */
  // loginTitle: 'Workshop',
  // loginTagline: 'Submit and track print jobs',
  // loginFooter: 'Ask Alex for an account',

  /**
   * Accent colour for buttons, selections, symbols and the app icon – a colour name from the Tailwind palette
   * (preview: https://tailwindcss.com/docs/colors):
   *
   *   red, orange, amber, yellow, lime, green, emerald, teal (default, OrcaSlicer's teal), cyan, sky, blue,
   *   indigo, violet, purple, fuchsia, pink, rose
   *
   * So that the app icon gets the new colour as well, run `npm run pwa-assets` once afterwards (for phones that
   * installed the app already, raise ICON_REVISION in scripts/icon-files.ts first).
   */
  accentColor: 'teal',
};

export default config;
