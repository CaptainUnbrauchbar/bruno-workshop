// Thumbnail of a card: the photo, otherwise a spool in its colour for filament, a wrench for tools, or a nut for parts.

import { Wrench } from 'lucide-react';
import type { CSSProperties } from 'react';
import { imageUrl } from '../../../shared/inventory/images';
import type { Item } from '../../../shared/inventory/schemas';
import { cn } from '../../lib/cn';
import { isValidHex } from '../../lib/inventory/attributes';
import { Nut } from '../icons';

export function ItemThumb({ item, className }: { item: Item; className?: string }) {
  if (item.image_key) {
    return (
      <img
        src={imageUrl(item.image_key)}
        alt=""
        loading="lazy"
        decoding="async"
        className={cn('shrink-0 rounded-lg bg-sunk object-cover', className)}
      />
    );
  }
  if (item.item_type === 'filament') {
    const hex = item.attributes.farbe_hex;
    const color = typeof hex === 'string' && isValidHex(hex) ? hex : null;
    return (
      <div className={cn('flex shrink-0 items-center justify-center rounded-lg bg-sunk', className)}>
        <span
          className={cn('spool size-4/5', !color && 'spool-empty')}
          style={color ? ({ '--c': color } as CSSProperties) : undefined}
          aria-hidden
        />
      </div>
    );
  }
  const Icon = item.item_type === 'tool' ? Wrench : Nut;
  return (
    <div className={cn('flex shrink-0 items-center justify-center rounded-lg bg-sunk', className)}>
      <Icon className="size-1/2 text-muted" aria-hidden />
    </div>
  );
}
