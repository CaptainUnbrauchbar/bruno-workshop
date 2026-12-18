// Display name of a category. Category names are data and stay as they are – except the built-in "Sonstiges" and
// "Werkzeug": they keep their stored values in both languages (scripts and agents send them), and are shown in the
// active language.

import { DEFAULT_CATEGORY, TOOL_CATEGORY, sameCategory } from '../../../shared/inventory/categories';
import { getT } from '../../i18n';

export const categoryName = (name: string): string => {
  if (sameCategory(name, DEFAULT_CATEGORY)) return getT().categories.other;
  if (sameCategory(name, TOOL_CATEGORY)) return getT().categories.toolBuiltin;
  return name;
};

/** The reverse for input: whoever types the display name of a built-in category means its stored value. */
export const categoryValue = (input: string): string => {
  if (sameCategory(input, getT().categories.other)) return DEFAULT_CATEGORY;
  if (sameCategory(input, getT().categories.toolBuiltin)) return TOOL_CATEGORY;
  return input;
};
