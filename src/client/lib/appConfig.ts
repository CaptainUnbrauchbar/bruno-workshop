// Namen der App: fest aus app.config.ts, sonst die Standardnamen der aktiven Sprache (src/shared/i18n/appNames.ts).

import { appNamesFor } from '../../shared/i18n/appNames';
import { INSTANCE } from '../../shared/i18n/instance';
import { getLanguage } from '../i18n';

/** Name der App, z. B. für Seitentitel: `${t.more.title} · ${appName()}`. */
export const appName = () => appNamesFor(INSTANCE, getLanguage()).appName;
/** Überschrift der Warteschlange (Admin). */
export const queueTitle = () => appNamesFor(INSTANCE, getLanguage()).queueTitle;
/** Heading of the inventory list (admin section). */
export const inventoryTitle = () => appNamesFor(INSTANCE, getLanguage()).inventoryTitle;
