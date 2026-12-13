// Sprache des Kontos (Mehr › Konto › Sprache): App-Standard, English, Deutsch. Gespeichert auf dem Server, damit
// sie auf allen Geräten und für Push-Nachrichten gilt. In Inventar und Druckwarteschlange gleich aufgebaut.

import { Check, LoaderCircle } from 'lucide-react';
import { LANGUAGES, LANGUAGE_NAMES, type Language } from '../../shared/i18n/core';
import { useAuthStatus, useSetLanguage } from '../api/queries';
import { useT } from '../i18n';
import { cn } from '../lib/cn';
import { useOnline } from '../lib/online';
import { toast } from '../lib/toast';
import { BottomSheet } from './BottomSheet';

export function LanguageSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const { data: auth } = useAuthStatus();
  const setLanguage = useSetLanguage();
  const online = useOnline();
  if (!auth) return null;
  const current = auth.language;
  const options: { value: Language | null; label: string }[] = [
    { value: null, label: t.more.languageDefault(LANGUAGE_NAMES[auth.default_language]) },
    ...LANGUAGES.map((lang) => ({ value: lang, label: LANGUAGE_NAMES[lang] })),
  ];

  return (
    <BottomSheet open={open} onClose={onClose} title={t.more.language} description={t.more.languageHint}>
      <div role="radiogroup" aria-label={t.more.language} className="space-y-2">
        {options.map(({ value, label }) => {
          const selected = value === current;
          const pending = setLanguage.isPending && setLanguage.variables === value;
          return (
            <button
              key={value ?? 'default'}
              type="button"
              role="radio"
              aria-checked={selected}
              lang={value ?? undefined}
              disabled={setLanguage.isPending || !online}
              title={online ? undefined : t.common.offlineHint}
              data-autofocus={selected ? true : undefined}
              className={cn('btn min-h-12 w-full justify-between', selected ? 'btn-tonal' : 'btn-secondary')}
              onClick={() => {
                if (selected) return onClose();
                setLanguage.mutate(value, {
                  onSuccess: (status) => {
                    onClose();
                    toast.success(
                      t.more.languageSaved(LANGUAGE_NAMES[status.language ?? status.default_language]),
                    );
                  },
                });
              }}
            >
              {label}
              {pending ? (
                <LoaderCircle className="size-5 animate-spin" aria-hidden />
              ) : (
                selected && <Check className="size-5" aria-hidden />
              )}
            </button>
          );
        })}
      </div>
    </BottomSheet>
  );
}
