import { useT } from '../../i18n';
import { formatNumber } from '../../lib/format';

/** What else lies on the plate of a slicing: "with 2 × foot.stl, 1 × lid.stl". */
export function OthersLine({
  others,
}: {
  others: readonly { file_id: number; filename: string | null; copies: number }[] | undefined;
}) {
  const t = useT();
  if (!others?.length) return null;
  return (
    <span className="muted block text-xs break-words">
      {t.slicing.others.with(
        others
          .map(({ file_id, filename, copies }) => `${formatNumber(copies)} × ${filename ?? `#${file_id}`}`)
          .join(', '),
      )}
    </span>
  );
}
