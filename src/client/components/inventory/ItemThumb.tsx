// Thumbnail of a card: the photo, otherwise a colour swatch for filament, otherwise the category icon.

import { Package } from 'lucide-react';
import { imageUrl } from '../../../shared/inventory/images';
import type { Item } from '../../../shared/inventory/schemas';
import { cn } from '../../lib/cn';
import { ColorSwatch } from './ColorSwatch';

export function ItemThumb({ item, className }: { item: Item; className?: string }) {
  if (item.image_key) {
    return (
      <img
        src={imageUrl(item.image_key)}
        alt=""
        loading="lazy"
        decoding="async"
        className={cn('shrink-0 rounded-xl bg-stone-200 object-cover dark:bg-stone-800', className)}
      />
    );
  }
  if (item.item_type === 'filament') {
    const hex = item.attributes.farbe_hex;
    return (
      <div
        className={cn(
          'flex shrink-0 items-center justify-center rounded-xl bg-stone-100 dark:bg-stone-800',
          className,
        )}
      >
        <ColorSwatch color={typeof hex === 'string' ? hex : undefined} className="size-3/5" />
      </div>
    );
  }
  return (
    <div
      className={cn(
        'flex shrink-0 items-center justify-center rounded-xl bg-stone-100 dark:bg-stone-800',
        className,
      )}
    >
      <Package className="size-1/2 text-stone-400 dark:text-stone-500" aria-hidden />
    </div>
  );
}
