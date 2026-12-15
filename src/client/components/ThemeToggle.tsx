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
      className="grid grid-cols-3 gap-0.5 rounded-[9px] bg-sunk p-[3px]"
    >
      {options.map(({ value, icon: Icon }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={current === value}
          onClick={() => setThemePreference(value)}
          className={cn(
            'btn btn-sm min-h-12 rounded-[7px]',
            current === value
              ? 'bg-surface text-ink shadow-[0_1px_0_var(--line-strong)]'
              : 'text-ink-2 hover:bg-surface/50',
          )}
        >
          <Icon className="size-4" aria-hidden />
          {t.theme[value]}
        </button>
      ))}
    </div>
  );
}
