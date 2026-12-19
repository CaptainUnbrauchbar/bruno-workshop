import { MapPin } from 'lucide-react';
import { memo } from 'react';
import { Link } from 'react-router';
import type { Item, Location } from '../../../shared/inventory/schemas';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';
import { formatNumber } from '../../lib/format';
import { itemPlace, type ItemPlace } from '../../lib/inventory/locations';
import { AttributeChips } from './AttributeChips';
import { ItemThumb } from './ItemThumb';
import { QuantityControls } from './QuantityControls';
import type { SlotBadgeText } from '../../lib/inventory/slotBadges';
import { SlotBadge } from './SlotBadge';
import { StockLevelGauge } from './StockLevel';

interface ItemCardProps {
  item: Item;
  selected?: boolean;
  /** Current search parameters, so that list and filters stay when the detail opens. */
  search?: string;
  /** Without the quick actions (people who may only read the inventory). */
  readOnly?: boolean;
  /** The AMS slot the spool sits in (`A1`, `Ext` …), from the bridge; `null` for none or not known. */
  slot?: SlotBadgeText | null;
  /** Where the item lies (`itemPlace`); left out: the last part of its path, without the location's note. */
  place?: ItemPlace | null;
}

const NO_LOCATIONS: ReadonlyMap<number, Location> = new Map();

/**
 * The lowest location with its note in brackets, “Box 4 (A1)”, in one line: a long note is cut first, the name
 * only when it fills the line alone. The full path stays in the tooltip.
 */
function PlaceText({ place }: { place: ItemPlace }) {
  return (
    <span className="flex min-w-12 overflow-hidden" title={place.path}>
      <span className="max-w-full shrink-0 truncate">{place.name}</span>
      {place.note !== null && (
        <>
          <span className="shrink-0 pl-1">(</span>
          <span className="min-w-0 truncate">{place.note}</span>
          <span className="shrink-0">)</span>
        </>
      )}
    </span>
  );
}

export const ItemCard = memo(function ItemCard({
  item,
  selected = false,
  search = '',
  readOnly = false,
  slot = null,
  place: given,
}: ItemCardProps) {
  const t = useT();
  const place = given === undefined ? itemPlace(item, NO_LOCATIONS) : given;
  return (
    <article
      className={cn('card flex flex-col', selected && 'ring-[1.5px] ring-mark')}
      aria-current={selected ? 'true' : undefined}
    >
      <Link
        to={{ pathname: `/item/${item.id}`, search }}
        className={cn('flex flex-1 gap-3 p-3 hover:bg-raised', readOnly ? '' : 'pb-2')}
      >
        <ItemThumb item={item} className="size-14" />
        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 leading-snug font-semibold break-words hyphens-auto">{item.name}</h3>
          <AttributeChips item={item} />
          <p className="muted mt-1 flex items-center gap-1 text-xs">
            <span className="figure code-text mr-1 shrink-0 font-semibold text-ink">{item.code}</span>
            <MapPin className="size-3.5 shrink-0" aria-hidden />
            {/* At least about six letters of the location stay, also beside a badge on a phone-wide card. */}
            {place ? (
              <PlaceText place={place} />
            ) : (
              <span className="min-w-12 truncate">{t.item.noLocation}</span>
            )}
            {/* Arrives with the bridge's answer: the negative margin keeps the line's height, so no card grows. */}
            {slot !== null && <SlotBadge label={slot.label} name={slot.name} className="-my-0.5 ml-1" />}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end">
          {item.stock_level !== null ? (
            <StockLevelGauge level={item.stock_level} />
          ) : (
            <>
              <span className="figure text-xl leading-tight font-semibold">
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
