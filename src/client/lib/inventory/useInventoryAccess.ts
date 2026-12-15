// What the signed-in person may do in the inventory: admins edit everything; people with an inventory permission
// only read the items of the kinds granted to them (the API filters the lists, this decides what the pages offer).

import { canEditInventory, readableItemTypes } from '../../../shared/permissions';
import type { ItemType } from '../../../shared/inventory/schemas';
import { useCurrentUser } from '../../api/queries';

export interface InventoryAccess {
  /** Create, change, delete, quantities, photos, labels, locations, categories. */
  canEdit: boolean;
  /** Kinds of items the person sees (admins: both). */
  types: ItemType[];
}

export function useInventoryAccess(): InventoryAccess {
  const user = useCurrentUser();
  if (!user) return { canEdit: false, types: [] };
  return { canEdit: canEditInventory(user), types: readableItemTypes(user) };
}
