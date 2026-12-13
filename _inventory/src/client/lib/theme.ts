// Darstellung System/Hell/Dunkel. Das Inline-Skript in index.html setzt die Klasse schon vor dem ersten
// Zeichnen; dieses Modul hält sie danach aktuell (auch wenn das System umschaltet).

export type ThemePreference = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'theme';
const media = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

export function getThemePreference(): ThemePreference {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

function applyTheme(pref: ThemePreference): void {
  const dark = pref === 'dark' || (pref === 'system' && media.matches);
  document.documentElement.classList.toggle('dark', dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0c0a09' : '#f5f5f4');
}

export function setThemePreference(pref: ThemePreference): void {
  try {
    if (pref === 'system') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, pref);
  } catch {
    // Privater Modus o. Ä.: Einstellung gilt dann nur für diese Sitzung.
  }
  applyTheme(pref);
  listeners.forEach((listener) => listener());
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

media.addEventListener('change', () => {
  if (getThemePreference() === 'system') applyTheme('system');
});
