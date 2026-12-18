import type { CSSProperties } from 'react';
import { cn } from '../../lib/cn';

/** The spool in its colour; a colour the bridge does not know is drawn grey and named as unknown. */
export function SpoolSwatch({
  color,
  empty,
  label,
  className,
}: {
  color: string | null;
  empty: boolean;
  label: string;
  className?: string;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn('spool', (empty || color === null) && 'spool-empty', className)}
      style={color && !empty ? ({ '--c': color } as CSSProperties) : undefined}
    />
  );
}
