// What both slicing views share (the admin's, AP-61, and a person's own, slicing for users): the layout's hooks, the
// centred page for a message, the busy line and the size of a face.

import { LoaderCircle } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { formatNumber } from '../../lib/format';

export const DESKTOP = '(min-width: 1024px)';

export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    media.addEventListener('change', update);
    update();
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}

/** The height of an element, kept up to date. */
export function useHeight<T extends HTMLElement>(): [(node: T | null) => void, number] {
  const [height, setHeight] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((node: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!node) {
      setHeight(0);
      return;
    }
    const update = () => setHeight(node.offsetHeight);
    observer.current = new ResizeObserver(update);
    observer.current.observe(node);
    update();
  }, []);
  return [ref, height];
}

/** The clock for "time since the state began": a tick a second while something runs. */
export function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  return now;
}

export function Centered({ children }: { children: ReactNode }) {
  return <div className="fixed inset-0 z-40 overflow-y-auto bg-ground px-4 pt-16">{children}</div>;
}

export function Busy({ text }: { text: string }) {
  return (
    <div className="muted flex items-center justify-center gap-2 py-6 text-sm" role="status">
      <LoaderCircle className="size-5 animate-spin" aria-hidden />
      {text}
    </div>
  );
}

/** "30 × 75 mm". */
export function faceSizeText(w: number, h: number): string {
  return `${formatNumber(Math.round(w * 10) / 10)} × ${formatNumber(Math.round(h * 10) / 10)} mm`;
}
