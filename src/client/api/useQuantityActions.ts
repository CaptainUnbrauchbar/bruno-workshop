// Mengenaktionen für Cards, Detailseite und Sheets: optimistisch, mit Toast und „Rückgängig“.
// Mehrere schnelle Änderungen am selben Teil werden in einem Toast zusammengefasst; „Rückgängig“
// sendet dann die Summe als inverses Delta.

import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { fillPercent, netWeight, numberAttribute } from '../../shared/filament';
import { formatNumber, formatQuantity, formatSigned } from '../../shared/format';
import type { Item, StockLevel } from '../../shared/schemas';
import { STOCK_LEVEL_LABELS, applyDelta } from '../../shared/stock';
import { dismissToast, isToastVisible, showToast, toast } from '../lib/toast';
import { getCachedItem, useAdjust, useSetStockLevel, useWeigh } from './queries';

/** Bisher zusammengefasste Änderung je Teil, solange dessen Toast sichtbar ist. */
const undoTotals = new Map<number, number>();

const toastId = (id: number) => `quantity-${id}`;

function vibrate() {
  if ('vibrate' in navigator) navigator.vibrate(10);
}

export function useQuantityActions() {
  const qc = useQueryClient();
  // `mutate` ist stabil, das Rückgabeobjekt von useMutation nicht.
  const { mutate: mutateAdjust, isPending: adjustPending } = useAdjust();
  const { mutate: mutateWeigh, isPending: weighPending } = useWeigh();
  const { mutate: mutateLevel, isPending: levelPending } = useSetStockLevel();

  const undo = useCallback(
    (item: Item, delta: number) => {
      undoTotals.delete(item.id);
      dismissToast(toastId(item.id));
      mutateAdjust(
        { id: item.id, delta },
        { onSuccess: (srv) => toast.info(`Rückgängig: ${formatQuantity(srv)}`) },
      );
    },
    [mutateAdjust],
  );

  const adjust = useCallback(
    (item: Item, delta: number) => {
      const current = getCachedItem(qc, item.id) ?? item;
      const next = applyDelta(current.quantity, delta);
      const applied = Math.round((next - current.quantity) * 10_000) / 10_000;
      if (applied === 0) {
        toast.info(`${item.name}: Bestand ist schon 0.`);
        return;
      }
      vibrate();

      const id = toastId(item.id);
      const total =
        Math.round(((isToastVisible(id) ? (undoTotals.get(item.id) ?? 0) : 0) + applied) * 10_000) / 10_000;
      undoTotals.set(item.id, total);

      mutateAdjust(
        { id: item.id, delta },
        {
          onError: () => {
            undoTotals.delete(item.id);
            dismissToast(id);
          },
        },
      );
      showToast({
        id,
        tone: 'success',
        message: `${item.name}: ${formatSigned(total)} ${item.unit} → ${formatQuantity({ quantity: next, unit: item.unit })}`,
        action: { label: 'Rückgängig', onClick: () => undo(item, -total) },
      });
    },
    [qc, mutateAdjust, undo],
  );

  /** Menge direkt setzen – läuft als Delta über `adjust`, damit Atomarität und Filament-Regeln greifen. */
  const setQuantity = useCallback(
    (item: Item, target: number) => {
      const current = getCachedItem(qc, item.id) ?? item;
      adjust(item, target - current.quantity);
    },
    [qc, adjust],
  );

  const weigh = useCallback(
    (item: Item, brutto: number) => {
      const current = getCachedItem(qc, item.id) ?? item;
      const leer = numberAttribute(current.attributes, 'leergewicht_g');
      if (leer === undefined) {
        toast.error('Für dieses Filament fehlt das Leergewicht der Spule.');
        return;
      }
      const diff = netWeight(brutto, leer) - current.quantity;
      vibrate();
      undoTotals.delete(item.id);
      mutateWeigh(
        { id: item.id, brutto },
        {
          onSuccess: (srv) => {
            const percent = fillPercent(srv.quantity, numberAttribute(srv.attributes, 'nenngewicht_g'));
            const fill = percent === null ? '' : ` (${formatNumber(Math.round(percent))} %)`;
            showToast({
              id: toastId(item.id),
              tone: 'success',
              message: `${item.name}: ${formatQuantity(srv)}${fill}`,
              action: diff !== 0 ? { label: 'Rückgängig', onClick: () => undo(item, -diff) } : undefined,
            });
          },
        },
      );
    },
    [qc, mutateWeigh, undo],
  );

  /** Geschätzten Füllstand setzen, mit „Rückgängig“ zur vorherigen Stufe. */
  const setLevel = useCallback(
    (item: Item, level: StockLevel) => {
      const current = getCachedItem(qc, item.id) ?? item;
      const previous = current.stock_level;
      if (previous === level || previous === null) return;
      vibrate();
      undoTotals.delete(item.id);
      const id = toastId(item.id);
      mutateLevel({ id: item.id, level }, { onError: () => dismissToast(id) });
      showToast({
        id,
        tone: 'success',
        message: `${item.name}: ${STOCK_LEVEL_LABELS[level]}${level === 'low' ? ' – bald nachkaufen' : ''}`,
        action: {
          label: 'Rückgängig',
          onClick: () => {
            dismissToast(id);
            mutateLevel(
              { id: item.id, level: previous },
              { onSuccess: () => toast.info(`Rückgängig: ${STOCK_LEVEL_LABELS[previous]}`) },
            );
          },
        },
      });
    },
    [qc, mutateLevel],
  );

  return { adjust, setQuantity, weigh, setLevel, pending: adjustPending || weighPending || levelPending };
}
