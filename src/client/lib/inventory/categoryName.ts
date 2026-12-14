// Display name of a category. Category names are data and stay as they are – except the built-in "Sonstiges": it
// keeps that stored value in both languages (scripts and agents send it), and is shown in the active language.

import { DEFAULT_CATEGORY, sameCategory } from '../../../shared/inventory/categories';
import { getT } from '../../i18n';

export const categoryName = (name: string): string =>
  sameCategory(name, DEFAULT_CATEGORY) ? getT().categories.other : name;

/** The reverse for input: whoever types the display name of the built-in category means "Sonstiges". */
export const categoryValue = (input: string): string =>
  sameCategory(input, getT().categories.other) ? DEFAULT_CATEGORY : input;
