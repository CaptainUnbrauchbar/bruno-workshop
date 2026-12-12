// Kleiner Toast-Speicher außerhalb von React, damit auch Mutation-Callbacks Meldungen zeigen können.

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface Toast {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'error';
  action?: ToastAction;
  /** Anzeigedauer in ms. */
  duration: number;
}

type Listener = () => void;

let toasts: Toast[] = [];
const listeners = new Set<Listener>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let counter = 0;
let paused = false;

function emit() {
  listeners.forEach((listener) => listener());
}

export function dismissToast(id: string): void {
  const timer = timers.get(id);
  if (timer) clearTimeout(timer);
  timers.delete(id);
  const next = toasts.filter((t) => t.id !== id);
  if (next.length !== toasts.length) {
    toasts = next;
    // Der Toast unter dem Zeiger ist weg – ohne pointerleave bliebe die Pause sonst hängen.
    if (paused) resumeToasts();
    emit();
  }
}

/**
 * Zeigt einen Toast. Gleiche `id` ersetzt einen sichtbaren Toast und startet die Zeit neu
 * (z. B. mehrfaches −1 am selben Teil). Höchstens drei Toasts gleichzeitig.
 */
export function showToast(input: Partial<Omit<Toast, 'message'>> & { message: string }): string {
  counter += 1;
  const toast: Toast = {
    id: input.id ?? `toast-${counter}`,
    message: input.message,
    tone: input.tone ?? 'info',
    action: input.action,
    duration: input.duration ?? (input.action ? 8000 : 3500),
  };
  const existing = timers.get(toast.id);
  if (existing) clearTimeout(existing);
  const others = toasts.filter((t) => t.id !== toast.id);
  toasts = [...others, toast].slice(-3);
  if (!paused)
    timers.set(
      toast.id,
      setTimeout(() => dismissToast(toast.id), toast.duration),
    );
  emit();
  return toast.id;
}

/** Zeit anhalten, solange Zeiger oder Fokus auf den Toasts liegt (sonst verschwindet „Rückgängig“ unter der Hand). */
export function pauseToasts(): void {
  paused = true;
  timers.forEach((timer) => clearTimeout(timer));
  timers.clear();
}

/** Danach bekommt jeder Toast noch einmal etwas Zeit. */
export function resumeToasts(): void {
  paused = false;
  for (const t of toasts) {
    timers.set(
      t.id,
      setTimeout(() => dismissToast(t.id), Math.min(t.duration, 4000)),
    );
  }
}

export function isToastVisible(id: string): boolean {
  return toasts.some((t) => t.id === id);
}

export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getToasts(): Toast[] {
  return toasts;
}

export const toast = {
  info: (message: string) => showToast({ message }),
  success: (message: string) => showToast({ message, tone: 'success' }),
  error: (message: string) => showToast({ message, tone: 'error', duration: 6000 }),
};
