// Sprache des Kontos (Mehr › Konto): App-Standard, English, Deutsch. In Inventar und Druckwarteschlange gleich.
// Gespeichert auf dem Server, damit sie auf allen Geräten gilt; die Sprachnamen stehen in ihrer eigenen Sprache.

import { Check, LoaderCircle } from 'lucide-react';
import { LANGUAGES, LANGUAGE_NAMES, type Language } from '../../shared/i18n/core';
import { useSetAccountLanguage } from '../api/queries';
import { useT } from '../i18n';
import { cn } from '../lib/cn';
import { useOnline } from '../lib/online';
import { BottomSheet } from './BottomSheet';

interface LanguageSheetProps {
  open: boolean;
  onClose: () => void;
  /** Gewählte Sprache des Kontos, `null` = Standard der Instanz. */
  value: Language | null;
  defaultLanguage: Language;
}

/** Beschriftung einer Wahl, z. B. „App default (English)“ oder „Deutsch“. */
export function useLanguageLabel(defaultLanguage: Language) {
  const t = useT();
  return (option: Language | null) =>
    option === null ? t.account.appDefault(LANGUAGE_NAMES[defaultLanguage]) : LANGUAGE_NAMES[option];
}

export function LanguageSheet({ open, onClose, value, defaultLanguage }: LanguageSheetProps) {
  const t = useT();
  const online = useOnline();
  const setLanguage = useSetAccountLanguage();
  const label = useLanguageLabel(defaultLanguage);
  const options: (Language | null)[] = [null, ...LANGUAGES];

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={t.account.language}
      description={t.account.languageHint}
    >
      <div role="radiogroup" aria-label={t.account.language} className="-mx-2 space-y-0.5">
        {options.map((option) => {
          const selected = option === value;
          const pending = setLanguage.isPending && setLanguage.variables === option;
          return (
            <button
              key={option ?? 'default'}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={!online || setLanguage.isPending}
              onClick={() => (selected ? onClose() : setLanguage.mutate(option, { onSuccess: onClose }))}
              className={cn(
                'flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left hover:bg-stone-100 dark:hover:bg-stone-800',
                selected && 'font-semibold',
              )}
            >
              <span className="min-w-0 flex-1" lang={option ?? undefined}>
                {label(option)}
              </span>
              {pending && <LoaderCircle className="size-5 animate-spin" aria-hidden />}
              {selected && <Check className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />}
            </button>
          );
        })}
      </div>
      {!online && <p className="muted mt-3 text-sm">{t.common.offlineHint}</p>}
    </BottomSheet>
  );
}
