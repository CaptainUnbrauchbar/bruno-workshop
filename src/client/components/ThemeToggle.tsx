import { Monitor, Moon, Sun } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { useT } from '../i18n';
import { cn } from '../lib/cn';
import { getThemePreference, setThemePreference, subscribeTheme, type ThemePreference } from '../lib/theme';

const options: { value: ThemePreference; icon: typeof Sun }[] = [
  { value: 'system', icon: Monitor },
  { value: 'light', icon: Sun },
  { value: 'dark', icon: Moon },
];

export function ThemeToggle() {
  const t = useT();
  const current = useSyncExternalStore(subscribeTheme, getThemePreference);
  return (
    <div
      role="radiogroup"
      aria-label={t.theme.label}
      className="grid grid-cols-3 gap-1 rounded-2xl bg-stone-200 p-1 dark:bg-stone-800"
    >
      {options.map(({ value, icon: Icon }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={current === value}
          onClick={() => setThemePreference(value)}
          className={cn(
            'btn btn-sm min-h-12 rounded-xl',
            current === value
              ? 'bg-white text-stone-900 shadow-sm dark:bg-stone-950 dark:text-stone-100'
              : 'text-stone-600 hover:bg-white/50 dark:text-stone-400 dark:hover:bg-stone-900/50',
          )}
        >
          <Icon className="size-4" aria-hidden />
          {t.theme[value]}
        </button>
      ))}
    </div>
  );
}
