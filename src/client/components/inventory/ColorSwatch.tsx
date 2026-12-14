import { isValidHex } from '../../lib/inventory/attributes';
import { cn } from '../../lib/cn';

interface ColorSwatchProps {
  color: string | undefined;
  className?: string;
  label?: string;
}

/** Colour swatch with a fine border, so that white on light and black on dark stay visible. */
export function ColorSwatch({ color, className, label }: ColorSwatchProps) {
  const valid = color !== undefined && isValidHex(color);
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn(
        'inline-block shrink-0 rounded-full ring-1 ring-black/15 ring-inset dark:ring-white/25',
        !valid &&
          'bg-[repeating-linear-gradient(45deg,#d6d3d1_0_4px,#f5f5f4_4px_8px)] dark:bg-[repeating-linear-gradient(45deg,#44403c_0_4px,#292524_4px_8px)]',
        className,
      )}
      style={valid ? { backgroundColor: color } : undefined}
    />
  );
}
