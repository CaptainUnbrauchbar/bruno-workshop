import type { Item } from '../../shared/schemas';
import { summaryChips } from '../lib/attributes';

export function AttributeChips({ item }: { item: Item }) {
  const chips = summaryChips(item);
  if (chips.length === 0) return null;
  return (
    <ul className="mt-1 flex flex-wrap gap-1" aria-label="Eigenschaften">
      {chips.map((chip, index) => (
        <li
          key={`${index}-${chip}`}
          className="rounded-md bg-stone-100 px-1.5 py-0.5 text-xs font-medium text-stone-700 dark:bg-stone-800 dark:text-stone-300"
        >
          {chip}
        </li>
      ))}
    </ul>
  );
}
