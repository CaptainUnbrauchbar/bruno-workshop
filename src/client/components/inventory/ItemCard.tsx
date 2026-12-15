import { MapPin } from 'lucide-react';
import { memo } from 'react';
import { Link } from 'react-router';
import type { Item } from '../../../shared/inventory/schemas';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';
import { formatNumber } from '../../lib/format';
import { AttributeChips } from './AttributeChips';
import { ItemThumb } from './ItemThumb';
import { QuantityControls } from './QuantityControls';
import { StockLevelGauge } from './StockLevel';

interface ItemCardProps {
  item: Item;
  selected?: boolean;
  /** Current search parameters, so that list and filters stay when the detail opens. */
  search?: string;
  /** Without the quick actions (people who may only read the inventory). */
  readOnly?: boolean;
}

export const ItemCard = memo(function ItemCard({
  item,
  selected = false,
  search = '',
  readOnly = false,
}: ItemCardProps) {
  const t = useT();
  return (
    <article
      className={cn('card flex flex-col', selected && 'ring-2 ring-accent-400 dark:ring-accent-400')}
      aria-current={selected ? 'true' : undefined}
    >
      <Link
        to={{ pathname: `/item/${item.id}`, search }}
        className={cn(
          'flex flex-1 gap-3 p-3 hover:bg-stone-50 dark:hover:bg-stone-800/40',
          readOnly ? 'rounded-2xl' : 'rounded-t-2xl pb-2',
        )}
      >
        <ItemThumb item={item} className="size-14" />
        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 leading-snug font-semibold break-words hyphens-auto">{item.name}</h3>
          <AttributeChips item={item} />
          <p className="muted mt-1 flex items-center gap-1 text-xs">
            <MapPin className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{item.location_path ?? t.item.noLocation}</span>
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end">
          {item.stock_level !== null ? (
            <StockLevelGauge level={item.stock_level} />
          ) : (
            <>
              <span className="text-2xl leading-tight font-bold tabular-nums">
                {formatNumber(item.quantity)}
              </span>
              <span className="muted text-xs">{item.unit}</span>
            </>
          )}
          {item.is_low && <span className="badge-low mt-1">{t.item.lowBadge}</span>}
        </div>
      </Link>
      {!readOnly && (
        <div className="px-3 pb-3">
          <QuantityControls item={item} />
        </div>
      )}
    </article>
  );
});
