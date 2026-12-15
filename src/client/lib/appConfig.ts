// Names of the app: fixed from app.config.ts, otherwise the default names of the active language (src/shared/i18n/appNames.ts).

import { appNamesFor } from '../../shared/i18n/appNames';
import { INSTANCE } from '../../shared/i18n/instance';
import { getLanguage } from '../i18n';

/** Name of the app, for example for page titles: `${t.more.title} · ${appName()}`. */
export const appName = () => appNamesFor(INSTANCE, getLanguage()).appName;
/** Heading of the queue (admin). */
export const queueTitle = () => appNamesFor(INSTANCE, getLanguage()).queueTitle;
/** Optional name of the admin for texts that mention them; `null` = the texts say “the admin”. */
export const adminName = () => INSTANCE.adminName;
/** Heading of the inventory list (admin section). */
export const inventoryTitle = () => appNamesFor(INSTANCE, getLanguage()).inventoryTitle;
/** Texts of the sign-in page set for the instance (`null` = the defaults: the app's name, the tagline, none). */
export const loginTexts = () => ({
  title: INSTANCE.loginTitle ?? appName(),
  tagline: INSTANCE.loginTagline,
  footer: INSTANCE.loginFooter,
});
