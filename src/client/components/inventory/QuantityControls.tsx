// Quick actions: parts −1/−5/+10/✎, tools −1/+1/✎, filament fill level + weighing + ✎.

import { Pencil } from 'lucide-react';
import { useState } from 'react';
import type { Item } from '../../../shared/inventory/schemas';
import { useQuantityActions } from '../../api/inventory/useQuantityActions';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';
import { useOnline } from '../../lib/online';
import { FillBar } from './FillBar';
import { QuantitySheet } from './QuantitySheet';
import { StockLevelButtons } from './StockLevel';
import { WeighSheet } from './WeighSheet';

const PART_STEPS = [-1, -5, 10] as const;
const TOOL_STEPS = [-1, 1] as const;

interface QuantityControlsProps {
  item: Item;
  /** Larger on the detail page. */
  large?: boolean;
}

export function QuantityControls({ item, large = false }: QuantityControlsProps) {
  const t = useT();
  const { adjust, setQuantity, weigh, setLevel } = useQuantityActions();
  const [sheet, setSheet] = useState<'quantity' | 'weigh' | null>(null);
  const close = () => setSheet(null);
  // Offline: disable the buttons (writing needs the network), a tooltip explains why.
  const online = useOnline();
  const offline = online ? {} : { disabled: true, title: t.common.offlineHint };

  if (item.stock_level !== null) {
    return (
      <StockLevelButtons
        value={item.stock_level}
        onChange={(level) => setLevel(item, level)}
        large={large}
        label={t.stock.estimateFor(item.name)}
        disabledReason={online ? undefined : t.common.offlineHint}
      />
    );
  }

  return (
    <>
      {item.item_type === 'filament' ? (
        <div className="flex items-center gap-2">
          <FillBar
            quantity={item.quantity}
            attributes={item.attributes}
            low={item.is_low}
            size={large ? 'lg' : 'sm'}
            className="flex-1"
          />
          <button type="button" className="btn btn-secondary" onClick={() => setSheet('weigh')} {...offline}>
            {t.quantity.weigh}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-icon"
            onClick={() => setSheet('quantity')}
            aria-label={t.quantity.change}
            {...offline}
          >
            <Pencil className="size-5" />
          </button>
        </div>
      ) : (
        <div className={cn('grid gap-2', item.item_type === 'tool' ? 'grid-cols-3' : 'grid-cols-4')}>
          {(item.item_type === 'tool' ? TOOL_STEPS : PART_STEPS).map((step) => (
            <button
              key={step}
              type="button"
              className={cn('btn btn-secondary figure text-lg font-semibold', large && 'min-h-14')}
              onClick={() => adjust(item, step)}
              disabled={!online || (step < 0 && item.quantity <= 0)}
              title={online ? undefined : t.common.offlineHint}
              aria-label={step < 0 ? t.quantity.take(-step) : t.quantity.add(step)}
            >
              {step < 0 ? `−${-step}` : `+${step}`}
            </button>
          ))}
          <button
            type="button"
            className={cn('btn btn-secondary btn-icon', large && 'min-h-14')}
            onClick={() => setSheet('quantity')}
            aria-label={t.quantity.enter}
            {...offline}
          >
            <Pencil className="size-5" />
          </button>
        </div>
      )}

      <QuantitySheet
        item={item}
        open={sheet === 'quantity'}
        onClose={close}
        onSet={(target) => setQuantity(item, target)}
        onAdjust={(delta) => adjust(item, delta)}
      />
      {item.item_type === 'filament' && (
        <WeighSheet
          item={item}
          open={sheet === 'weigh'}
          onClose={close}
          onWeigh={(brutto) => weigh(item, brutto)}
        />
      )}
    </>
  );
}
