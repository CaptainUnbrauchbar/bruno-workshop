// A state of the design “Konsole” in one of the tones of lib/printer.ts: a short word in brackets (without a word, a
// small square); `rail` for the dark navigation, which keeps its dark colours in both modes.

import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import type { Light, Tone } from '../../lib/printer';

export const TONE_TEXT: Record<Tone, string> = {
  accent: 'text-accent-ink',
  ok: 'text-ok',
  warn: 'text-warn',
  bad: 'text-bad',
  ink: 'text-ink-2',
  muted: 'text-muted',
};

export const RAIL_TONE_TEXT: Record<Tone, string> = {
  accent: 'text-rail-accent',
  ok: 'text-rail-ok',
  warn: 'text-rail-warn',
  bad: 'text-rail-bad',
  ink: 'text-rail-ink',
  muted: 'text-rail-muted',
};

export function MachineLight({
  light,
  rail = false,
  className,
  children,
}: {
  light: Light;
  rail?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <span
      className={cn(
        'led',
        (rail ? RAIL_TONE_TEXT : TONE_TEXT)[light.tone],
        light.live && 'led-live',
        className,
      )}
    >
      {children}
    </span>
  );
}
